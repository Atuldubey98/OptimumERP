const expenseService = require("../../services/expense.service");
const expenseCategoryService = require("../../services/expenseCategory.service");
const { expenseDto } = require("../../dto/expense.dto");
const { getDisplaySettingForOrg } = require("../../services/setting.service");
const { moneyUtils } = require("../../utils");
const Expense = require("../../models/expense.model");

const formalizeExpenseForAi = (expense, decimalDigits) => {
  if (!expense) return null;
  return {
    _id: expense._id,
    name: expense.name,
    amount: moneyUtils.fromSmallestUnit(expense.amount, decimalDigits),
    category: expense.category?.name || expense.category || "Uncategorized",
    date: expense.date,
    refNo: expense.refNo,
  };
};

const formalizeExpenseCategoryForAi = (category) => {
  if (!category) return null;
  return {
    _id: category._id,
    name: category.name,
  };
};

const expenseHandlers = {
  list_expenses: async (params) => {
    try {
      const displaySetting = await getDisplaySettingForOrg(params.org);
      const currencyConfig = displaySetting
        ? await moneyUtils.getCurrencyConfigByCode(displaySetting.currency)
        : null;
      const decimalDigits = currencyConfig?.decimal_digits ?? 2;

      const page = Math.max(parseInt(params.page, 10) || 1, 1);
      const limit = Math.min(Math.max(parseInt(params.limit, 10) || 10, 1), 25);
      const skip = (page - 1) * limit;

      const filter = { org: params.org };
      if (params.category) {
        const categories = await expenseCategoryService.getExpenseCategoryListForOrg(params.org);
        const category = categories.find(c => 
          c.name.toLowerCase().includes(params.category.toLowerCase())
        );
        if (!category) {
          return {
            data: [],
            matchedCategory: false,
            message: `No expense category found matching "${params.category}".`,
            pagination: {
              total: 0,
              page,
              limit,
              totalPages: 0,
              hasMore: false,
            },
          };
        }
        filter.category = category._id;
      }

      if (params.date) {
        const startOfDay = new Date(params.date);
        startOfDay.setHours(0, 0, 0, 0);
        const endOfDay = new Date(params.date);
        endOfDay.setHours(23, 59, 59, 999);
        filter.date = { $gte: startOfDay, $lte: endOfDay };
      } else if (params.startDate || params.endDate) {
        filter.date = {};
        if (params.startDate) filter.date.$gte = new Date(params.startDate);
        if (params.endDate) filter.date.$lte = new Date(params.endDate);
      }

      const [total, expenses] = await Promise.all([
        Expense.countDocuments(filter),
        Expense.find(filter)
          .select("name amount category date refNo")
          .populate("category", "name")
          .sort({ date: -1 })
          .skip(skip)
          .limit(limit)
          .lean(),
      ]);

      return {
        data: expenses.map(e => formalizeExpenseForAi(e, decimalDigits)),
        pagination: {
          total,
          page,
          limit,
          totalPages: Math.ceil(total / limit),
          hasMore: total > page * limit,
        },
      };
    } catch (error) {
      throw error;
    }
  },

  create_expense: async ({ org, createdBy, user, ...params }) => {
    try {
      const displaySetting = await getDisplaySettingForOrg(org);
      const currencyConfig = displaySetting
        ? await moneyUtils.getCurrencyConfigByCode(displaySetting.currency)
        : null;
      const decimalDigits = currencyConfig?.decimal_digits ?? 2;
      const toSmallest = (val) => moneyUtils.toSmallestUnit(val, decimalDigits);

      const rawParams = {
        ...params,
        category: null,
        amount: toSmallest(params.amount),
        org
      };

      const validated = await expenseDto.validateAsync({ ...rawParams, createdBy: createdBy?.toString() });

      let categoryId = null;
      if (params.category) {
        const categories = await expenseCategoryService.getExpenseCategoryListForOrg(org);
        let category = categories.find(c => 
          c.name.toLowerCase() === params.category.toLowerCase()
        );

        if (!category) {
          category = await expenseCategoryService.create({
            name: params.category,
            org: org,
            ...(createdBy && { createdBy: createdBy.toString() }),
          });
          expenseCategoryService.invalidateExpenseCategoryCache(org);
        }
        categoryId = category._id.toString();
      }

      const body = { ...validated, category: categoryId, org };

      const expense = await expenseService.createExpense(body);
      return formalizeExpenseForAi(await Expense.findById(expense._id).populate("category").lean(), decimalDigits);
    } catch (error) {
      throw error;
    }
  },

  list_expense_categories: async (params) => {
    try {
      const categories = await expenseCategoryService.getExpenseCategoryListForOrg(params.org);
      return categories.map(formalizeExpenseCategoryForAi);
    } catch (error) {
      throw error;
    }
  },

  create_expense_category: async (params) => {
    try {
      const category = await expenseCategoryService.create({
        name: params.name,
        org: params.org,
        ...(params.createdBy && { createdBy: params.createdBy.toString() }),
      });
      expenseCategoryService.invalidateExpenseCategoryCache(params.org);
      return formalizeExpenseCategoryForAi(category);
    } catch (error) {
      throw error;
    }
  }
};

module.exports = expenseHandlers;
