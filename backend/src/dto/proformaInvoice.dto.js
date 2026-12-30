const Joi = require("joi");
const itemSchema = Joi.object({
  name: Joi.string().required().label("Item name"),
  price: Joi.number().integer().min(0).required().label("Price"),
  quantity: Joi.number().positive().required().label("Quantity"),
  code: Joi.string().allow("").optional().label("Code"),
  um: Joi.string().label("Unit of measurement"),
  tax: Joi.string().label("GST applicable"),
  product: Joi.string().allow("", null).optional().label("Product ID"),
});
const proformaInvoiceDto = Joi.object({
  party: Joi.string().required().label("Party"),
  billingAddress: Joi.string().required().label("Billing Address"),
  sequence: Joi.number().required().label("Proforma Invoice No"),
  description: Joi.string().optional().allow("").label("Description"),
  prefix: Joi.string().required().allow("").label("Prefix"),
  terms: Joi.string().optional().allow("").label("Terms and Conditions"),
  org: Joi.string().optional(),
  items: Joi.array().items(itemSchema).min(1).required().label("Invoice Items"),
  date: Joi.date().required().label("Invoice date"),
  poNo: Joi.string().label("PO Number").allow("").optional(),
  poDate: Joi.string().label("PO Date").allow("").optional(),
  shippingCharges: Joi.number().integer().min(0).default(0).label("Shipping Charges"),
  status: Joi.string()
    .default("draft")
    .valid("draft", "pending", "sent", "accepted", "declined")
    .label("Status"),
  createdBy: Joi.string().optional().label("Created By"),
  updatedBy: Joi.string().optional().label("Updated By"),
});

module.exports = proformaInvoiceDto;
