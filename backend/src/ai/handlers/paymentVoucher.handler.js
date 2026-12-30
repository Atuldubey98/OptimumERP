const { createStandalonePaymentVoucher, createPaymentVoucherForDoc, addPaymentToDoc } = require("../../services/paymentVoucher.service");
const { executeMongoDbTransaction } = require("../../services/crud.service");
const partyService = require("../../services/party.service");
const PaymentVoucher = require("../../models/paymentVoucher.model");
const Invoice = require("../../models/invoice.model");
const Purchase = require("../../models/purchase.model");
const { moneyUtils } = require("../../utils");
const settingService = require("../../services/setting.service");
const { createPaymentVoucherDto, addPaymentDto } = require("../../dto/paymentVoucher.dto");

const formalizePaymentVoucherForAi = (v, decimalDigits) => {
  if (!v) return null;
  return {
    _id: v._id,
    num: v.num,
    partyName: v.party?.name || v.party,
    amount: moneyUtils.fromSmallestUnit(v.amount, decimalDigits),
    paymentMode: v.paymentMode,
    date: v.date,
    voucherType: v.voucherType,
    description: v.description,
    refDocModel: v.refDocModel,
  };
};

const createPaymentVoucher = async (params) => {
  const { org, createdBy, user, ...body } = params;

  const displaySetting = await settingService.getDisplaySettingForOrg(org);
  const currencyConfig = await moneyUtils.getCurrencyConfigByCode(displaySetting?.currency || "INR");
  const decimalDigits = currencyConfig?.decimal_digits ?? 2;

  const resolvedVoucherType = body.refDocModel
    ? (body.refDocModel === "invoice" ? "receipt" : "payment")
    : body.voucherType;

  const date = body.date || new Date().toISOString().split("T")[0];
  const amount = moneyUtils.toSmallestUnit(body.amount, decimalDigits);

  const isLinkedDoc = Boolean(body.refDocId && body.refDocModel);
  let party = null;
  if (body.partyId || body.partyName) {
    party = await partyService.findOne({
      org,
      partyId: body.partyId,
      name: body.partyName,
    });
    if (!party && !isLinkedDoc) {
      throw new Error("Party not found. Ask the user to confirm an existing party or provide full details (including billing address) to create one.");
    }
  } else if (!isLinkedDoc) {
    throw new Error("Party is required for a standalone payment voucher.");
  }

  const voucherData = {
    ...(party && { party: party._id.toString() }),
    amount,
    paymentMode: body.paymentMode,
    date,
    voucherType: resolvedVoucherType,
    description: body.description || "",
  };

  if (isLinkedDoc) {
    await addPaymentDto.validateAsync(voucherData);
  } else {
    await createPaymentVoucherDto.validateAsync({
      ...voucherData,
      createdBy: createdBy?.toString(),
      org: org?.toString(),
    });
  }

  const voucher = await executeMongoDbTransaction(async (session) => {
    if (isLinkedDoc) {
      return await addPaymentToDoc({
        id: body.refDocId,
        orgId: org,
        userId: createdBy,
        body: voucherData,
        docModel: body.refDocModel,
        voucherType: resolvedVoucherType,
        session,
      });
    }

    return await createStandalonePaymentVoucher({
      orgId: org,
      userId: createdBy,
      body: voucherData,
      session
    });
  });

  return formalizePaymentVoucherForAi(await PaymentVoucher.findById(voucher._id).populate("party", "name").lean(), decimalDigits);
};

const findPaymentVoucher = async (params) => {
  const filter = { org: params.org };
  if (params.voucherId) filter._id = params.voucherId;
  if (params.voucherNumber) filter.num = params.voucherNumber;

  const voucher = await PaymentVoucher.findOne(filter)
    .select("num party amount paymentMode date voucherType description refDocModel")
    .populate("party", "name")
    .lean();
  if (!voucher) {
    throw new Error("Payment voucher not found");
  }
  const displaySetting = await settingService.getDisplaySettingForOrg(params.org);
  const currencyConfig = await moneyUtils.getCurrencyConfigByCode(displaySetting?.currency || "INR");
  const decimalDigits = currencyConfig?.decimal_digits ?? 2;

  return formalizePaymentVoucherForAi(voucher, decimalDigits);
};

const listDocumentVouchers = async (params) => {
  const { org, docNumber, docModel } = params;

  const Model = docModel === "invoice" ? Invoice : Purchase;
  const doc = await Model.findOne({ num: docNumber, org }).select("_id").lean();

  if (!doc) {
    throw new Error(`${docModel} not found`);
  }

  const vouchers = await PaymentVoucher.find({
    org,
    refDoc: doc._id,
    refDocModel: docModel
  })
    .select("num party amount paymentMode date voucherType description refDocModel")
    .populate("party", "name")
    .lean();

  const displaySetting = await settingService.getDisplaySettingForOrg(org);
  const currencyConfig = await moneyUtils.getCurrencyConfigByCode(displaySetting?.currency || "INR");

  const decimalDigits = currencyConfig?.decimal_digits ?? 2;

  return vouchers.map(v => formalizePaymentVoucherForAi(v, decimalDigits));
};

const paymentVoucherHandler = {
  create_payment_voucher: createPaymentVoucher,
  find_payment_voucher: findPaymentVoucher,
  list_document_vouchers: listDocumentVouchers,
};

module.exports = paymentVoucherHandler;
