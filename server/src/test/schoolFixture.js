import { randomBytes } from "node:crypto";
import { prisma } from "../lib/prisma.js";
import { runWithoutTenant, runWithTenant } from "../lib/tenant.js";
import { loginAs, startTestServer } from "./httpHarness.js";

export const THIS_YEAR = "2025-26";

/**
 * Server plus throwaway classes, pupils, and staff inside the seeded school.
 * Everything made here carries one tag, which `close()` uses to remove it again.
 */
export async function startSchoolFixture() {
  process.env.JWT_SECRET ||= "api-test-secret";
  process.env.CLIENT_ORIGIN ||= "http://127.0.0.1";
  process.env.COOKIE_SECURE = "false";
  process.env.RATE_LIMIT_STORE = "memory";
  delete process.env.VERCEL;

  const tag = `fx${randomBytes(4).toString("hex")}`;
  const server = await startTestServer();
  const principal = await loginAs(server, { email: "principal@school.edu" });
  if (principal.status !== 200) throw new Error(`Seeded principal could not sign in: ${principal.text}`);
  const tenantId = principal.json.user.tenantId;
  const inTenant = (fn) => runWithTenant(tenantId, fn);
  const create = (model, data) => inTenant(() => prisma[model].create({ data: { ...data, tenantId } }));
  let serial = 0;
  const className = `T${tag}`;

  return {
    server,
    principal,
    tenantId,
    tag,
    inTenant,
    create,
    className,
    as: (person, path, { method = "GET", body, headers } = {}) =>
      server.request(path, { method, body, headers, jar: person.jar }),
    makeClass: (section = `S${(serial += 1)}`, over = {}) => create("classSection", { className, section, ...over }),
    makeSubject: (name = `Subject ${(serial += 1)}`, over = {}) =>
      create("subject", { name, className, maxMarks: 100, ...over }),
    makeExam: (over = {}) =>
      create("exam", {
        name: `${tag} exam ${(serial += 1)}`,
        type: "UNIT_TEST",
        term: "Term 1",
        academicYear: THIS_YEAR,
        date: new Date(),
        ...over,
      }),
    makePupil: (cls, over = {}) =>
      create("student", {
        name: `Pupil ${(serial += 1)}`,
        rollNo: String(serial),
        classSectionId: cls.id,
        academicYear: THIS_YEAR,
        status: "ACTIVE",
        ...over,
      }),
    /** Creates the account through the API and signs in. `teaches` is [[class, subject], …]. */
    async makeStaff({ role = "TEACHER", teaches = [] } = {}) {
      const email = `${tag}-${(serial += 1)}@school.edu`;
      const made = await server.request("/api/users", {
        method: "POST",
        jar: principal.jar,
        body: { name: `Staff ${serial}`, email, password: "password123", role },
      });
      if (made.status !== 201) throw new Error(made.text);
      for (const [cls, subject] of teaches) {
        await create("teacherAssignment", { userId: made.json.id, classSectionId: cls.id, subjectId: subject.id });
      }
      await inTenant(() => prisma.user.update({ where: { id: made.json.id }, data: { mustChangePassword: false } }));
      const login = await loginAs(server, { email });
      if (login.status !== 200) throw new Error(login.text);
      return { id: made.json.id, email, jar: login.jar };
    },
    async close() {
      await runWithoutTenant(async () => {
        const staff = await prisma.user.findMany({ where: { email: { startsWith: tag } }, select: { id: true } });
        const staffIds = staff.map((s) => s.id);
        await prisma.exam.deleteMany({ where: { name: { startsWith: tag } } });
        await prisma.subject.deleteMany({ where: { className } });
        await prisma.classSection.deleteMany({ where: { className } });
        await prisma.markAudit.deleteMany({ where: { changedById: { in: staffIds } } });
        await prisma.activityAudit.deleteMany({ where: { actorId: { in: staffIds } } });
        await prisma.user.deleteMany({ where: { id: { in: staffIds } } });
      });
      await server.close();
    },
  };
}
