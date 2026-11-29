import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  QuestionPaperReadError,
  extractJsonObject,
  extractPdfLiteralText,
  parseQuestionPaperAiPayload,
  questionPaperAiConfig,
  readQuestionPaper,
  sanitizeAiError,
} from "./questionPaperAi.js";

describe("question paper reading", () => {
  it("parses fenced JSON into a marking guide", () => {
    const guide = parseQuestionPaperAiPayload(
      {
        choices: [
          {
            message: {
              content: "```json\n{\"questions\":[{\"label\":\"1\",\"prompt\":\"What is a verb?\",\"maxMarks\":2,\"expectedAnswer\":\"A doing word.\",\"markingPoints\":[\"doing word\"]}]}\n```",
            },
          },
        ],
      },
      20
    );
    assert.equal(guide.questions[0].label, "1");
    assert.equal(guide.questions[0].maxMarks, 2);
    assert.deepEqual(guide.questions[0].markingPoints, ["doing word"]);
    assert.equal(guide.warning, null);
  });

  it("rejects a response with no questions", () => {
    assert.throws(
      () => parseQuestionPaperAiPayload({ choices: [{ message: { content: "{\"questions\":[]}" } }] }, 10),
      QuestionPaperReadError
    );
    assert.equal(extractJsonObject("not json"), null);
  });

  it("reports a missing API key instead of calling the network", async () => {
    await assert.rejects(
      () => readQuestionPaper({ files: [{ mimeType: "image/jpeg", bytes: Buffer.from([1]) }], env: {} }),
      /not configured/
    );
    assert.equal(questionPaperAiConfig({}).configured, false);
    assert.equal(questionPaperAiConfig({ OPENAI_API_KEY: "sk-test" }).configured, true);
  });

  it("strips secrets from reader errors", () => {
    const text = sanitizeAiError(new Error("unauthorized Bearer sk-abcdef1234567890 extra"));
    assert.equal(text.includes("sk-abcdef"), false);
    assert.match(text, /\[key\]/);
  });

  it("pulls literal strings out of a simple PDF", () => {
    const pdf = Buffer.from("stream (What is photosynthesis?) Tj (5 marks) Tj endstream");
    const text = extractPdfLiteralText(pdf);
    assert.match(text, /photosynthesis/);
    assert.match(text, /5 marks/);
  });
});
