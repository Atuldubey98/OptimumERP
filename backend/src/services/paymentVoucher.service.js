const PaymentVoucher = require("../models/paymentVoucher.model");
const Transaction = require("../models/transaction.model");
const Setting = require("../models/settings.model");
const OrgModel = require("../models/org.model");
const { billUtils } = require("../utils");

const getNextSequence = async (orgId, session) => {
  const setting = await Setting.findOneAndUpdate(
    { org: orgId },
    { $inc: { "sequenceCounters.paymentVoucher": 1 } },
    { session, new: true }
  );
  if (!setting) {
    throw new Error("Organization settings not found");
  }

  const sequence = setting.sequenceCounters?.paymentVoucher || 1;
  const prefix = setting.transactionPrefix?.paymentVoucher || "";
  const num = prefix + sequence;
  return { sequence, prefix, num, financialYear: setting.financialYear };
};

const updateDocPaymentStatus = async ({ doc }) => {
  const grandTotal = billUtils.calculateGrandTotal(doc);
  const totalPaid = doc.paymentVoucherBalance || 0;

  doc.status = totalPaid >= grandTotal ? "paid" : "unpaid";
};

exports.createPaymentVoucher = async ({ orgId, userId, body, doc, docModel, voucherType, session }) => {
  const { sequence, prefix, num, financialYear: settingFY } = await getNextSequence(orgId, session);

  const fy = (doc && doc.financialYear) ? doc.financialYear : settingFY;
  if (!fy || !fy.start || !fy.end) {
    throw new Error("Financial year configuration is missing or invalid");
  }

  const resolvedVoucherType = doc
    ? (docModel === "invoice" ? "receipt" : "payment")
    : (voucherType || body.voucherType);

  if (typeof body.amount !== "number" || !Number.isFinite(body.amount) || body.amount <= 0) {
    throw new Error("Payment amount must be greater than zero");
  }

  if (doc) {
    const grandTotal = billUtils.calculateGrandTotal(doc);
    const totalPaid = doc.paymentVoucherBalance || 0;
    const remaining = grandTotal - totalPaid;
    if (remaining <= 0) {
      throw new Error(`${docModel} ${doc.num || doc._id} is already fully paid`);
    }
    if (body.amount > remaining) {
      throw new Error(`Payment amount exceeds the remaining balance for ${docModel} ${doc.num || doc._id}`);
    }
  }

  const voucherData = {
    org: orgId,
    party: doc ? doc.party : body.party,
    createdBy: userId,
    updatedBy: userId,
    voucherType: resolvedVoucherType,
    amount: body.amount,
    paymentMode: body.paymentMode,
    description: body.description || (doc ? `Payment for ${doc.num}` : `${resolvedVoucherType === "receipt" ? "Receipt" : "Payment"} voucher`),
    date: body.date,
    financialYear: {
      start: fy.start,
      end: fy.end
    },
    sequence,
    prefix,
    num,
  };

  if (doc) {
    voucherData.refDoc = doc._id;
    voucherData.refDocModel = docModel;
  }

  const voucher = new PaymentVoucher(voucherData);
  await voucher.save({ session });

  const transaction = new Transaction({
    org: orgId,
    createdBy: userId,
    docModel: "payment_voucher",
    financialYear: {
      start: voucher.financialYear.start,
      end: voucher.financialYear.end
    },
    date: voucher.date,
    total: voucher.amount,
    totalTax: 0,
    shippingCharges: 0,
    party: voucher.party,
    doc: voucher._id,
    voucherType: voucher.voucherType,
  });
  await transaction.save({ session });
  await OrgModel.updateOne(
    { _id: orgId },
    { $inc: { "relatedDocsCount.paymentVouchers": 1 } },
    { session }
  );

  return voucher;
};

exports.addPaymentToDoc = async ({ id, orgId, userId, body, docModel, voucherType, session }) => {
  const Model = require(`../models/${docModel}.model`);
  const doc = await Model.findOne({ _id: id, org: orgId }).session(session);
  if (!doc) throw new Error(`${docModel} not found`);

  const resolvedVoucherType = docModel === "invoice" ? "receipt" : docModel === "purchase" ? "payment" : (voucherType || body.voucherType);

  const voucher = await exports.createPaymentVoucher({
    orgId,
    userId,
    body,
    doc,
    docModel,
    voucherType: resolvedVoucherType,
    session
  });

  if (!doc.paymentVouchers) doc.paymentVouchers = [];
  doc.paymentVouchers.push(voucher._id);
  doc.paymentVoucherBalance = (doc.paymentVoucherBalance || 0) + voucher.amount;
  doc.updatedBy = userId;

  await updateDocPaymentStatus({ doc });
  await doc.save({ session });

  return voucher;
};


exports.createPaymentVoucherForDoc = async ({ doc, docModel, voucherType, body, userId, session }) => {
  return exports.createPaymentVoucher({
    orgId: doc.org,
    userId,
    body,
    doc,
    docModel,
    voucherType,
    session
  });
};

exports.createStandalonePaymentVoucher = async ({ orgId, userId, body, session }) => {
  if (body.refDoc && body.refDocModel) {
    return await exports.addPaymentToDoc({
      id: body.refDoc,
      orgId,
      userId,
      body,
      docModel: body.refDocModel,
      voucherType: body.refDocModel === "invoice" ? "receipt" : body.refDocModel === "purchase" ? "payment" : body.voucherType,
      session
    });
  }
  return exports.createPaymentVoucher({
    orgId,
    userId,
    body,
    session
  });
};

exports.updatePaymentVoucher = async ({ id, orgId, userId, body, session }) => {
  const voucher = await PaymentVoucher.findOne({ _id: id, org: orgId }).session(session);
  if (!voucher) throw new Error("Payment voucher not found");

  const oldAmount = voucher.amount;
  const fields = ["amount", "paymentMode", "description", "date", "party"];
  fields.forEach(field => {
    if (body[field] !== undefined) voucher[field] = body[field];
  });
  if (voucher.refDocModel === "invoice") {
    voucher.voucherType = "receipt";
  } else if (voucher.refDocModel === "purchase") {
    voucher.voucherType = "payment";
  } else if (body.voucherType) {
    voucher.voucherType = body.voucherType;
  }
  voucher.updatedBy = userId;

  if (voucher.amount <= 0) {
    throw new Error("Payment amount must be greater than zero");
  }

  let linkedDoc = null;
  if (voucher.refDoc && voucher.refDocModel && oldAmount !== voucher.amount) {
    const Model = require(`../models/${voucher.refDocModel}.model`);
    linkedDoc = await Model.findOne({ _id: voucher.refDoc, org: orgId }).session(session);
    if (linkedDoc) {
      const grandTotal = billUtils.calculateGrandTotal(linkedDoc);
      const nextBalance = (linkedDoc.paymentVoucherBalance || 0) - oldAmount + voucher.amount;
      if (nextBalance > grandTotal) {
        throw new Error(`Payment amount exceeds the remaining balance for ${voucher.refDocModel} ${linkedDoc.num || linkedDoc._id}`);
      }
      linkedDoc.paymentVoucherBalance = nextBalance;
      linkedDoc.updatedBy = userId;
    }
  }

  await voucher.save({ session });

  await Transaction.updateOne(
    { docModel: "payment_voucher", doc: voucher._id, org: orgId },
    {
      $set: {
        total: voucher.amount,
        date: voucher.date,
        party: voucher.party,
        voucherType: voucher.voucherType,
      }
    },
    { session }
  );

  if (linkedDoc) {
    await updateDocPaymentStatus({ doc: linkedDoc });
    await linkedDoc.save({ session });
  }

  return voucher;
};

exports.deletePaymentVoucher = async ({ id, orgId, session }) => {
  const voucher = await PaymentVoucher.findOne({ _id: id, org: orgId }).session(session);
  if (!voucher) {
    throw new Error("Payment voucher not found");
  }

  if (voucher.refDoc && voucher.refDocModel) {
    const Model = require(`../models/${voucher.refDocModel}.model`);
    const doc = await Model.findOne({ _id: voucher.refDoc }).session(session);
    if (doc && doc.paymentVouchers) {
      doc.paymentVouchers.pull(voucher._id);
      doc.paymentVoucherBalance = (doc.paymentVoucherBalance || 0) - voucher.amount;
      await updateDocPaymentStatus({ doc });
      await doc.save({ session });
    }
  }

  await Transaction.softDelete({ docModel: "payment_voucher", doc: voucher._id }).session(session);
  await PaymentVoucher.softDelete({ _id: voucher._id }).session(session);
  await OrgModel.updateOne(
    { _id: orgId },
    { $inc: { "relatedDocsCount.paymentVouchers": -1 } },
    { session }
  );
};

exports.deleteManyPaymentVouchers = async ({ ids, refDoc, refDocModel, orgId, session }) => {
  const filter = { org: orgId };
  if (ids) {
    filter._id = { $in: ids };
  } else if (refDoc && refDocModel) {
    filter.refDoc = refDoc;
    filter.refDocModel = refDocModel;
  } else {
    throw new Error("Either ids or refDoc and refDocModel must be provided to deleteManyPaymentVouchers");
  }

  const vouchers = await PaymentVoucher.find(filter).session(session);
  if (!vouchers || vouchers.length === 0) {
    return;
  }

  if (ids) {
    for (const voucher of vouchers) {
      if (!voucher.refDoc || !voucher.refDocModel) continue;

      const Model = require(`../models/${voucher.refDocModel}.model`);
      const doc = await Model.findOne({ _id: voucher.refDoc }).session(session);
      if (doc) {
        if (doc.paymentVouchers) doc.paymentVouchers.pull(voucher._id);
        doc.paymentVoucherBalance = (doc.paymentVoucherBalance || 0) - voucher.amount;
        await updateDocPaymentStatus({ doc });
        await doc.save({ session });
      }
    }
  }

  const matchedIds = vouchers.map(v => v._id);
  await Transaction.softDeleteMany({ docModel: "payment_voucher", doc: { $in: matchedIds } }).session(session);
  await PaymentVoucher.softDeleteMany({ _id: { $in: matchedIds } }).session(session);

  await OrgModel.updateOne(
    { _id: orgId },
    { $inc: { "relatedDocsCount.paymentVouchers": -vouchers.length } },
    { session }
  );
};

exports.deleteMany = exports.deleteManyPaymentVouchers;

