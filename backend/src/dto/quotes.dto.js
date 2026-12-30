const Joi = require("joi");
const itemSchema = Joi.object({
  name: Joi.string().required(),
  price: Joi.number().integer().min(0).required(),
  quantity: Joi.number().positive().required(),
  um: Joi.string().default("none"),
  code : Joi.string().default("HSN/SAC Code").allow(""),
  tax: Joi.string().default("none"),
  product: Joi.string().allow("", null).optional().label("Product ID"),
});

const quoteDto = Joi.object({
  party: Joi.string().required().label("Party"),
  description: Joi.string().optional().allow("").label("Description"),
  billingAddress: Joi.string().required().label("Party Address"),
  terms: Joi.string().optional().allow("").label("Terms and Conditions"),
  prefix : Joi.string().required().allow("").label("Prefix"),
  org : Joi.string().optional(),
  items: Joi.array().items(itemSchema).min(1).required().label("Quotation Items"),
  date: Joi.date().required().label("Quotation date"),
  sequence: Joi.number()
    .required()
    .label("Quote No."),
  status: Joi.string()
    .default("draft")
    .valid("draft", "pending", "sent", "accepted", "declined")
    .label("Status"),
  createdBy: Joi.string().optional().label("Created By"),
  updatedBy: Joi.string().optional().label("Updated By"),
}).options({ stripUnknown: true });

module.exports = { quoteDto };
