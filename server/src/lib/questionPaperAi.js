/**
 * Read an uploaded question paper and turn it into a marking guide.
 * Images go to a vision model. PDFs are read as text first, then structured.
 * The co-ordinator reviews the result before teachers use it.
 */

import { normalizeQuestions } from "./answerScripts.js";

export class QuestionPaperReadError extends Error {
  constructor(message) {
    super(message);
    this.name = "QuestionPaperReadError";
    this.status = 422;
    this.expose = true;
  }
}

const SYSTEM_PROMPT = `You read a school examination question paper and produce a marking guide for teachers who will validate handwritten answers.
Return JSON only, with no markdown, in this shape:
{"questions":[{"label":"1","prompt":"cleaned question text","maxMarks":5,"expectedAnswer":"model answer","markingPoints":["point that earns marks"]}]}
Rules:
- Keep the paper's question order.
- label is the question number printed on the paper, such as 1, 2, or 1a.
- prompt is the question a student would read, with spelling and broken lines cleaned up. Keep the meaning. Do not add a new question.
- If a part has its own marks, make it its own question. If parts share one total, keep them in one prompt.
- maxMarks is a number. Use the marks printed on the paper, including brackets such as [5] or (5 marks). If no marks are printed, use 1.
- expectedAnswer is a concise model answer the teacher compares with the handwritten script. Prefer an answer or marking scheme printed on the paper. If none is printed, write the expected answer from the question itself.
- markingPoints are the short checks a teacher uses to decide a full mark, a partial mark, or no mark.
- Do not include student names or instructions such as "write your roll number".`;

export function questionPaperAiConfig(env = process.env) {
  const apiKey = String(env.QUESTION_PAPER_AI_API_KEY || env.OPENAI_API_KEY || "").trim();
  const baseUrl = String(env.QUESTION_PAPER_AI_BASE_URL || "https://api.openai.com/v1")
    .trim()
    .replace(/\/$/, "");
  const model = String(env.QUESTION_PAPER_AI_MODEL || "gpt-4o-mini").trim() || "gpt-4o-mini";
  return { apiKey, baseUrl, model, configured: Boolean(apiKey) };
}

export function extractJsonObject(text) {
  const raw = String(text || "").trim();
  if (!raw) return null;
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const body = fenced ? fenced[1].trim() : raw;
  try {
    return JSON.parse(body);
  } catch {
    const start = body.indexOf("{");
    const end = body.lastIndexOf("}");
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(body.slice(start, end + 1));
      } catch {
        return null;
      }
    }
    return null;
  }
}

export function messageText(content) {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === "string") return part;
        if (part?.text) return part.text;
        return "";
      })
      .join("\n")
      .trim();
  }
  return "";
}

export function parseQuestionPaperAiPayload(payload, subjectMaxMarks) {
  const content = messageText(payload?.choices?.[0]?.message?.content);
  const parsed = extractJsonObject(content);
  if (!parsed || !Array.isArray(parsed.questions)) {
    throw new QuestionPaperReadError(
      "The reader did not return a question list. Try again, or enter the questions yourself."
    );
  }
  const normalized = normalizeQuestions(parsed.questions, subjectMaxMarks, { enforceCeiling: false });
  if (normalized.error) {
    throw new QuestionPaperReadError(normalized.error);
  }
  if (!normalized.questions.length) {
    throw new QuestionPaperReadError(
      "The reader did not find any questions. Check the upload, or enter the questions yourself."
    );
  }
  return normalized;
}

export function sanitizeAiError(error) {
  const raw = String(error?.message || error || "The question paper could not be read.")
    .replace(/sk-[A-Za-z0-9_-]{8,}/g, "[key]")
    .replace(/Bearer\s+[A-Za-z0-9._~+/-]+=*/gi, "Bearer [key]")
    .replace(/\s+/g, " ")
    .trim();
  return raw.slice(0, 300) || "The question paper could not be read.";
}

/** Best-effort text from a PDF that stores strings literally. Compressed papers need the PDF reader. */
export function extractPdfLiteralText(bytes) {
  const buf = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes || []);
  const source = buf.toString("latin1");
  const parts = [];
  const pattern = /\((?:\\.|[^\\)]){2,}\)/g;
  for (const match of source.matchAll(pattern)) {
    const inner = match[0].slice(1, -1);
    const text = inner
      .replace(/\\n/g, "\n")
      .replace(/\\r/g, "\n")
      .replace(/\\t/g, " ")
      .replace(/\\\(/g, "(")
      .replace(/\\\)/g, ")")
      .replace(/\\\\/g, "\\")
      .replace(/[^\S\n]+/g, " ")
      .trim();
    if (text && /[A-Za-z0-9]/.test(text)) parts.push(text);
  }
  return parts.join("\n").slice(0, 50000);
}

export async function extractPdfText(bytes) {
  const buf = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes || []);
  try {
    const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
    const data = new Uint8Array(buf);
    const doc = await pdfjs.getDocument({ data, disableWorker: true, useSystemFonts: true }).promise;
    const pages = [];
    const limit = Math.min(doc.numPages, 12);
    for (let pageNo = 1; pageNo <= limit; pageNo += 1) {
      const page = await doc.getPage(pageNo);
      const content = await page.getTextContent();
      const line = (content.items || [])
        .map((item) => item?.str || "")
        .join(" ")
        .replace(/\s+/g, " ")
        .trim();
      if (line) pages.push(line);
    }
    const text = pages.join("\n\n").trim();
    if (text.length >= 40) return text;
  } catch (error) {
    console.error("Question-paper PDF text extract failed:", error?.message || error);
  }
  const literal = extractPdfLiteralText(buf);
  if (literal.trim().length >= 40) return literal.trim();
  throw new QuestionPaperReadError(
    "This PDF has no readable text. Upload photos of the question paper pages instead."
  );
}

function dataUrl(mimeType, bytes) {
  const buf = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes || []);
  return `data:${mimeType};base64,${buf.toString("base64")}`;
}

async function prepareReading(files) {
  const list = files || [];
  if (!list.length) {
    throw new QuestionPaperReadError("Upload the question paper before reading it.");
  }
  if (list.length > 12) {
    throw new QuestionPaperReadError("Upload at most 12 question-paper pages to read at once.");
  }
  const images = [];
  const texts = [];
  for (const file of list) {
    const mime = file.mimeType;
    const bytes = file.bytes;
    if (!bytes?.length) {
      throw new QuestionPaperReadError("One question-paper file could not be loaded. Upload it again.");
    }
    if (mime === "application/pdf") {
      texts.push(await extractPdfText(bytes));
    } else if (mime === "image/jpeg" || mime === "image/png" || mime === "image/webp") {
      images.push({ mimeType: mime, bytes });
    } else {
      throw new QuestionPaperReadError("The question paper must be a PDF or JPEG, PNG, or WebP photos.");
    }
  }
  return { images, texts };
}

export async function readQuestionPaper({
  files,
  subjectName,
  subjectMaxMarks,
  env = process.env,
  fetchImpl = globalThis.fetch,
} = {}) {
  const config = questionPaperAiConfig(env);
  if (!config.configured) {
    throw new QuestionPaperReadError(
      "Question-paper reading is not configured. Enter the questions yourself, or set QUESTION_PAPER_AI_API_KEY."
    );
  }
  const prepared = await prepareReading(files);
  const content = [
    {
      type: "text",
      text: `Subject: ${subjectName || "Unknown"}. Theory maximum for the whole paper: ${
        subjectMaxMarks ?? "not set"
      }. Read the question paper and return the marking guide JSON.`,
    },
  ];
  if (prepared.texts.length) {
    content.push({
      type: "text",
      text: `Question paper text:\n${prepared.texts.join("\n\n---\n\n").slice(0, 50000)}`,
    });
  }
  for (const image of prepared.images) {
    content.push({
      type: "image_url",
      image_url: { url: dataUrl(image.mimeType, image.bytes) },
    });
  }

  let response;
  try {
    response = await fetchImpl(`${config.baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${config.apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: config.model,
        temperature: 0.1,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: SYSTEM_PROMPT },
          { role: "user", content },
        ],
      }),
      signal: AbortSignal.timeout(25000),
    });
  } catch (error) {
    if (error instanceof QuestionPaperReadError) throw error;
    throw new QuestionPaperReadError(
      `The question paper could not be read. ${sanitizeAiError(error)}`
    );
  }

  const bodyText = await response.text();
  if (!response.ok) {
    let detail = "";
    try {
      const parsed = JSON.parse(bodyText);
      detail = parsed?.error?.message || parsed?.error || "";
    } catch {
      detail = bodyText;
    }
    throw new QuestionPaperReadError(
      `The question paper could not be read (${response.status}). ${sanitizeAiError(detail)}`
    );
  }
  let payload;
  try {
    payload = JSON.parse(bodyText);
  } catch {
    throw new QuestionPaperReadError("The reader returned a response that was not JSON.");
  }
  const guide = parseQuestionPaperAiPayload(payload, subjectMaxMarks);
  return { ...guide, model: config.model };
}
