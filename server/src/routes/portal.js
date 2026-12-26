import { Router } from "express";
import { rateLimit } from "../lib/rateLimit.js";
import jwt from "jsonwebtoken";
import { prisma } from "../lib/prisma.js";
import { auth, requireRole, schoolSessionBlock } from "../middleware/auth.js";
import { loadApprovedResults } from "../lib/consolidated.js";
import { ensurePendingSchema } from "../lib/ensureSchema.js";
import { hashPortalToken, mintPortalToken } from "../lib/portalToken.js";
import { resolvePortalExpiry } from "../lib/portalExpiry.js";
import { runWithoutTenant, runWithTenant } from "../lib/tenant.js";

export const portalRouter = Router();

function signPortalJwt(link) {
  return jwt.sign(
    {
      kind: "portal",
      linkId: link.id,
      tenantId: link.tenantId,
      studentIds: link.studentIds,
      examId: link.examId || null,
    },
    process.env.JWT_SECRET,
    { algorithm: "HS256", expiresIn: "12h" }
  );
}

async function loadActiveLink(token) {
  if (!token) return null;
  const link = await runWithoutTenant(() =>
    prisma.portalAccessLink.findUnique({
      where: { tokenHash: hashPortalToken(token) },
    })
  );
  if (!link || link.revokedAt) return null;
  if (link.expiresAt && new Date(link.expiresAt).getTime() < Date.now()) return null;
  return link;
}

function portalAuth(req, res, next) {
  const header = req.headers.authorization || "";
  const bearer = header.startsWith("Bearer ") ? header.slice(7) : null;
  if (!bearer) return res.status(401).json({ error: "Unauthorized" });
  try {
    const payload = jwt.verify(bearer, process.env.JWT_SECRET, { algorithms: ["HS256"] });
    if (payload?.kind !== "portal" || !payload.linkId || !payload.tenantId) {
      return res.status(401).json({ error: "Invalid portal session" });
    }
    req.portal = payload;
    return schoolSessionBlock(payload.tenantId)
      .then((blocked) => {
        if (blocked) return res.status(blocked.status).json({ error: blocked.error });
        return runWithTenant(payload.tenantId, () => next());
      })
      .catch(next);
  } catch {
    return res.status(401).json({ error: "Invalid portal session" });
  }
}

portalRouter.post(
  "/links",
  auth,
  requireRole("PRINCIPAL", "EXAM_COORDINATOR"),
  async (req, res) => {
    await ensurePendingSchema();
    const { studentIds, examId, label, expiresAt } = req.body || {};
    const ids = [...new Set((Array.isArray(studentIds) ? studentIds : []).map(String).filter(Boolean))];
    if (!ids.length) return res.status(400).json({ error: "Select at least one student" });

    const students = await prisma.student.findMany({
      where: { id: { in: ids } },
      select: { id: true },
    });
    if (students.length !== ids.length) {
      return res.status(400).json({ error: "One or more students were not found" });
    }

    if (examId) {
      const exam = await prisma.exam.findUnique({ where: { id: examId } });
      if (!exam) return res.status(400).json({ error: "Exam not found" });
    }

    const expiry = resolvePortalExpiry(expiresAt);
    if (!expiry.ok) return res.status(400).json({ error: expiry.error });
    const expires = expiry.expiresAt;

    const raw = mintPortalToken();
    const link = await prisma.portalAccessLink.create({
      data: {
        tokenHash: hashPortalToken(raw),
        label: label ? String(label).slice(0, 120) : null,
        studentIds: ids,
        examId: examId || null,
        expiresAt: expires,
        createdById: req.user.userId,
      },
    });

    res.status(201).json({
      id: link.id,
      label: link.label,
      studentIds: link.studentIds,
      examId: link.examId,
      expiresAt: link.expiresAt,
      createdAt: link.createdAt,
      token: raw,
      portalPath: `/portal#t=${encodeURIComponent(raw)}`,
    });
  }
);

portalRouter.get(
  "/links",
  auth,
  requireRole("PRINCIPAL", "EXAM_COORDINATOR"),
  async (_req, res) => {
    await ensurePendingSchema();
    const links = await prisma.portalAccessLink.findMany({
      orderBy: { createdAt: "desc" },
      take: 50,
      select: {
        id: true,
        label: true,
        studentIds: true,
        examId: true,
        expiresAt: true,
        revokedAt: true,
        createdAt: true,
      },
    });
    res.json(links);
  }
);

portalRouter.post(
  "/links/:id/revoke",
  auth,
  requireRole("PRINCIPAL", "EXAM_COORDINATOR"),
  async (req, res) => {
    await ensurePendingSchema();
    try {
      const link = await prisma.portalAccessLink.update({
        where: { id: req.params.id },
        data: { revokedAt: new Date() },
        select: { id: true, revokedAt: true },
      });
      res.json(link);
    } catch (err) {
      if (err?.code === "P2025") return res.status(404).json({ error: "Link not found" });
      throw err;
    }
  }
);


const portalSessionLimit = rateLimit({
  name: "portal-session",
  windowMs: 15 * 60 * 1000,
  // Families often share a mobile carrier's address, and links cannot be guessed.
  max: 300,
  message: "Too many portal session attempts. Try again later.",
});

portalRouter.post("/session", portalSessionLimit, async (req, res) => {
  await ensurePendingSchema();
  const token = req.body?.token;
  const link = await loadActiveLink(token);
  if (!link) return res.status(401).json({ error: "Invalid or expired portal link" });
  const blocked = await schoolSessionBlock(link.tenantId);
  if (blocked) return res.status(blocked.status).json({ error: blocked.error });
  const students = link.studentIds?.length
    ? await runWithTenant(link.tenantId, () =>
        prisma.student.findMany({
          where: { id: { in: link.studentIds } },
          select: { id: true, name: true, rollNo: true },
        })
      )
    : [];
  const byId = new Map(students.map((s) => [s.id, s]));
  const orderedStudents = (link.studentIds || []).map((id) => {
    const row = byId.get(id);
    return row
      ? { id: row.id, name: row.name, rollNo: row.rollNo }
      : { id, name: null, rollNo: null };
  });
  res.json({
    token: signPortalJwt(link),
    studentIds: link.studentIds,
    students: orderedStudents,
    examId: link.examId,
    label: link.label,
  });
});

portalRouter.get("/marks", portalAuth, async (req, res) => {
  await ensurePendingSchema();
  const link = await prisma.portalAccessLink.findUnique({
    where: { id: req.portal.linkId },
    select: {
      id: true,
      revokedAt: true,
      expiresAt: true,
      studentIds: true,
      examId: true,
    },
  });
  if (!link || link.revokedAt) return res.status(401).json({ error: "Link revoked" });
  if (link.expiresAt && new Date(link.expiresAt).getTime() < Date.now()) {
    return res.status(401).json({ error: "Link expired" });
  }

  const studentId = String(req.query.studentId || link.studentIds[0] || "");
  if (!link.studentIds.includes(studentId)) {
    return res.status(403).json({ error: "Student not on this link" });
  }

  const [student, linkedExam, latestExam] = await Promise.all([
    prisma.student.findUnique({
      where: { id: studentId },
      select: {
        id: true,
        name: true,
        rollNo: true,
        guardianName: true,
        classSection: { select: { className: true, section: true } },
      },
    }),
    link.examId
      ? prisma.exam.findUnique({
          where: { id: link.examId },
          select: { id: true, name: true, term: true, academicYear: true, date: true, consolidationMaxMarks: true },
        })
      : Promise.resolve(null),
    link.examId
      ? Promise.resolve(null)
      : prisma.exam.findFirst({
          orderBy: { date: "desc" },
          select: { id: true, name: true, term: true, academicYear: true, date: true, consolidationMaxMarks: true },
        }),
  ]);
  if (!student) return res.status(404).json({ error: "Student not found" });

  const exam = linkedExam || latestExam;
  if (!exam) return res.status(404).json({ error: "No exam available" });

  const { byStudent } = await loadApprovedResults({
    students: [student],
    className: student.classSection.className,
    exam,
  });
  const result = byStudent.get(student.id);

  res.json({
    student: {
      id: student.id,
      name: student.name,
      rollNo: student.rollNo,
      classLabel: `${student.classSection.className}-${student.classSection.section}`,
      guardianName: student.guardianName,
    },
    linkedStudents: link.studentIds,
    exam: {
      id: exam.id,
      name: exam.name,
      term: exam.term,
      academicYear: exam.academicYear,
      date: exam.date,
    },
    subjects: result.subjects.map(({ maxLabel, ...subject }) => ({ ...subject, maxMarks: maxLabel })),
    overallPercent: result.percent,
    overallGrade: result.grade,
  });
});
