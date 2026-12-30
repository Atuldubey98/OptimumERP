const Joi = require("joi");

const expenseDto = Joi.object({
  description: Joi.string().required().label("Description"),
  amount: Joi.number().integer().positive().required().label("Amount"),
  category: Joi.string().allow(null),
  date: Joi.string().optional(),
  createdBy: Joi.string().optional(),
  updatedBy: Joi.string().optional(),
  org: Joi.string().optional(),
}).options({ stripUnknown: true });

module.exports = { expenseDto };
