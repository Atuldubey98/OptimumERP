const { streamText, tool, jsonSchema, generateObject } = require("ai");
const getHandler = require("./handlers");
const rawTools = require("./tools");
const logger = require("../logger");
const { aiUtils } = require("../utils");
const { getProvider } = require("./providers");

const toolDisplayMap = {
  download_report: "Generating report link...",
  download_bill: "Preparing document download...",
  find_bills: "Searching documents...",
  create_bill: "Generating billing document...",
  get_parties: "Fetching customer details...",
  create_party: "Creating customer record...",
  get_party_ledger: "Loading account ledger...",
  get_product_details: "Searching products...",
  create_product: "Creating item...",
  create_contact: "Creating contact...",
  get_contacts: "Retrieving contact details...",
  send_email: "Sending email...",
  create_payment_voucher: "Creating payment voucher...",
  find_payment_voucher: "Fetching payment voucher...",
  list_expenses: "Listing expenses...",
  create_expense: "Creating expense...",
  list_expense_categories: "Listing expense categories...",
  create_expense_category: "Creating expense category...",
  get_activity_log: "Fetching history...",
  get_business_stats: "Fetching business performance data...",
  list_document_vouchers: "Fetching list of vouchers...",
  get_taxes: "Fetching taxes...",
  get_ums: "Fetching units of measure...",
};

const getToolCapabilities = () => {
  return Object.keys(toolDisplayMap).map((key) =>
    key.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase())
  );
};

const toolCapabilityMap = Object.keys(toolDisplayMap).reduce((acc, key) => {
  acc[key] = key.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase());
  return acc;
}, {});

const convertToSdkMessages = (messages) => {
  const toolCallIdToName = {};
  for (const msg of messages) {
    if ((msg.role === "assistant" || msg.role === "ai") && msg.tool_calls) {
      for (const tc of msg.tool_calls) {
        if (tc.id) toolCallIdToName[tc.id] = tc.function?.name || "unknown";
      }
    }
  }

  return messages
    .map((msg) => {
      if (msg.role === "system") {
        return { role: "system", content: msg.content || "" };
      }

      if (msg.role === "user") {
        if (msg.images?.length > 0) {
          return {
            role: "user",
            content: [
              { type: "text", text: msg.content || "" },
              ...msg.images.map((img) => ({ type: "image", image: img })),
            ],
          };
        }
        return { role: "user", content: msg.content || "" };
      }

      if (msg.role === "assistant" || msg.role === "ai") {
        if (!msg.tool_calls?.length) {
          return { role: "assistant", content: msg.content || "" };
        }
        const content = [];
        if (msg.content) content.push({ type: "text", text: msg.content });
        for (const tc of msg.tool_calls) {
          const args =
            typeof tc.function?.arguments === "string"
              ? JSON.parse(tc.function.arguments)
              : tc.function?.arguments || {};
          content.push({
            type: "tool-call",
            toolCallId: tc.id,
            toolName: tc.function?.name,
            args,
          });
        }
        return { role: "assistant", content };
      }

      if (msg.role === "tool") {
        const toolName = toolCallIdToName[msg.tool_call_id] || "unknown";
        let result;
        try {
          result = JSON.parse(msg.content);
        } catch {
          result = { content: msg.content };
        }
        return {
          role: "tool",
          content: [
            {
              type: "tool-result",
              toolCallId: msg.tool_call_id,
              toolName,
              result,
            },
          ],
        };
      }

      return null;
    })
    .filter(Boolean);
};

const buildSdkTools = (body, onProgress) => {
  const record = {};

  for (const t of rawTools) {
    const name = t.function.name;
    const handler = getHandler(name);

    record[name] = tool({
      description: t.function.description,
      parameters: jsonSchema(t.function.parameters),
      execute: async (args) => {
        if (onProgress) {
          onProgress({ type: "status", message: toolDisplayMap[name] || name });
        }

        if (!handler) {
          return { success: false, message: `Action '${name}' is not supported.` };
        }

        try {
          const result = await handler({
            ...args,
            org: body?.org,
            createdBy: body?.createdBy,
            user: body?.user,
          });

          return {
            success: true,
            data: aiUtils.cleanPayloadForAi(result) ?? {},
            _downloads: result?.downloads || [],
          };
        } catch (error) {
          logger.error(`Tool Execution Error [${name}]: ${error.message}`);
          return { success: false, message: error.message };
        }
      },
    });
  }

  return record;
};

const extractErrorMessage = (error) => {
  if (!error) return "Unknown error occurred.";
  if (typeof error === "string") return error;
  if (error.data?.error?.message) return error.data.error.message;
  if (typeof error.responseBody === "string") {
    try {
      const parsed = JSON.parse(error.responseBody);
      if (parsed?.error?.message) return parsed.error.message;
      if (typeof parsed?.error === "string") return parsed.error;
      if (parsed?.message) return parsed.message;
    } catch {
      if (error.responseBody.trim()) return error.responseBody;
    }
  }
  return error.message || error.cause?.message || String(error);
};

const aiFactory = ({ provider, apiKey }) => {
  const hosts = {
    ollama: process.env.OLLAMA_HOST,
    grok: process.env.GROK_HOST,
    openrouter: process.env.OPENROUTER_HOST,
  };
  const host = hosts[provider];

  const { client: aiProvider, processImage } = getProvider(provider, { apiKey, host });

  const stream = async (model, { messages = [], body, tools: enableTools = true, maxTokens, onProgress, onChunk, abortSignal }) => {
    try {
      const allDownloads = new Map();
      const newMessages = [];

      const sdkTools = enableTools ? buildSdkTools(body, onProgress) : undefined;
      const sdkMessages = convertToSdkMessages(messages);

      logger.info("Sending request to AI Provider");
      if (onProgress) onProgress({ type: "status", message: "Thinking..." });

      const generateOptions = {
        model: aiProvider(model),
        messages: sdkMessages,
        abortSignal,
        temperature: 0,
      };

      if (sdkTools) {
        generateOptions.tools = sdkTools;
        generateOptions.maxSteps = 10;
        generateOptions.onStepFinish = ({ toolCalls, toolResults }) => {
          if (!toolCalls?.length) return;

          newMessages.push({
            role: "assistant",
            content: "",
            tool_calls: toolCalls.map((tc) => ({
              id: tc.toolCallId,
              type: "function",
              function: {
                name: tc.toolName,
                arguments: JSON.stringify(tc.args),
              },
            })),
          });

          for (const tr of toolResults || []) {
            const resultStr =
              typeof tr.result === "string" ? tr.result : JSON.stringify(tr.result);

            newMessages.push({
              role: "tool",
              content: resultStr,
              tool_call_id: tr.toolCallId,
            });

            if (tr.result?._downloads?.length) {
              tr.result._downloads.forEach((d) => {
                if (d.url) allDownloads.set(d.url, d);
              });
            }
          }
        };
      }

      if (maxTokens) {
        generateOptions.maxTokens = maxTokens;
      }

      let streamError = null;
      generateOptions.onError = ({ error }) => {
        streamError = error;
      };

      const result = streamText(generateOptions);

      let finalText = "";
      for await (const part of result.fullStream) {
        if (part.type === "text-delta") {
          finalText += part.textDelta;
          if (onChunk) {
            onChunk(part.textDelta);
          }
        } else if (part.type === "error") {
          streamError = part.error;
        }
      }

      if (abortSignal?.aborted) {
        logger.info("Chat generation was aborted by the user.");
        return { text: finalText, downloads: [], newMessages: [], aborted: true };
      }

      if (streamError) {
        throw streamError;
      }

      if (finalText) {
        newMessages.push({ role: "assistant", content: finalText });
      }

      const downloads = Array.from(allDownloads.values());
      logger.info("AI response complete");

      return { text: finalText, downloads, newMessages };
    } catch (error) {
      if (process.env.NODE_ENV === "development") console.log(error);

      if (error.name === "AbortError" || error.message === "AbortError" || abortSignal?.aborted) {
        logger.info("Chat generation was aborted by the user.");
        return { text: "", downloads: [], newMessages: [], aborted: true };
      }

      logger.error(`Critical Chat Flow Error: ${extractErrorMessage(error)}`);
      return { text: "", downloads: [], newMessages: [], error: extractErrorMessage(error) };
    }
  };

  const generateObjectMethod = async (model, { messages = [], schema, mode = "json", maxTokens, abortSignal } = {}) => {
    try {
      const sdkMessages = convertToSdkMessages(messages);
      const { object } = await generateObject({
        model: aiProvider(model),
        messages: sdkMessages,
        schema: jsonSchema(schema),
        temperature: 0,
        mode,
        maxTokens,
        abortSignal,
      });

      return { object };
    } catch (error) {
      if (process.env.NODE_ENV === "development") console.log(error);

      if (error.name === "AbortError" || error.message === "AbortError" || abortSignal?.aborted) {
        logger.info("Object generation was aborted by the user.");
        throw error;
      }

      logger.error(`Critical Object Generation Error: ${error.message}`);
      throw error;
    }
  };

  return Object.freeze({ stream, processImage, generateObject: generateObjectMethod });
};

aiFactory.getAIInstanceForProvider = async (orgId, providerId = null) => {
  const settingService = require("../services/setting.service");
  const { decrypt } = require("../services/hashing.service");

  const settings = await settingService.getDetailedSettingForOrg(orgId);
  const providers = settings?.aiProviders || [];

  const provider = providerId
    ? providers.find((p) => p._id.toString() === providerId && p.isActive)
    : providers.find((p) => p.isDefault && p.isActive) || providers.find((p) => p.isActive);

  if (!provider) return { ai: null, settings };

  const apiKey = decrypt(provider.fields.apiKey);
  logger.info(`Initializing provider: ${provider.provider} (${provider._id})`);

  return {
    ai: aiFactory({ provider: provider.provider, apiKey }),
    settings,
    providerType: provider.provider,
    defaultModel: provider.fields.defaultModel,
  };
};

aiFactory.toolDisplayMap = toolDisplayMap;
aiFactory.toolCapabilityMap = toolCapabilityMap;
aiFactory.getToolCapabilities = getToolCapabilities;

module.exports = aiFactory;
