const aiFactory = require("../../ai");
const factory = require("../../ai/prompts/factory");
const { AiProviderNotFound } = require("../../errors/chat.error");
const Joi = require("joi");
const logger = require("../../logger");

const icebreakers = async (req, res) => {
  const orgId = req.params.orgId;

  const body = await Joi.object({
    message: Joi.string().required(),
    userPrompt: Joi.string().allow("").optional(),
    providerId: Joi.string().optional(),
    model: Joi.string().optional(),
  }).validateAsync(req.body);

  const { ai, defaultModel, settings } = await aiFactory.getAIInstanceForProvider(orgId, body.providerId);

  if (!ai) {
    throw new AiProviderNotFound();
  }

  const iceBreakers = settings?.assistant?.iceBreakers;

  if (settings?.assistant?.enabled === false || !iceBreakers?.enabled || !iceBreakers?.autogenerate) {
    return res.status(200).json({
      success: true,
      data: {
        prompts: [],
      },
    });
  }

  try {
    const capabilities = aiFactory.getToolCapabilities ? aiFactory.getToolCapabilities() : [];
    const systemPrompt = factory.iceBreakersPrompt({ capabilities }).build();
    const userPrompt = factory.iceBreakersUserPrompt({
      assistantMessage: body.message,
      userMessage: body.userPrompt,
    }).build();

    const messages = [
      { role: "system", content: systemPrompt },
      { role: "user", content: userPrompt },
    ];

    const schema = {
      type: "object",
      properties: {
        prompts: {
          type: "array",
          items: {
            type: "string",
          },
          maxItems: 3,
        },
      },
      required: ["prompts"],
    };

    const { object } = await ai.generateObject(body.model || defaultModel, {
      messages,
      schema,
    });

    return res.status(200).json({
      success: true,
      data: {
        prompts: object.prompts.slice(0, 3),
      },
    });
  } catch (err) {
    logger.error(`Error generating icebreakers: ${err.message}`);
    return res.status(200).json({
      success: true,
      data: {
        prompts: [],
      },
    });
  }
};

module.exports = icebreakers;
