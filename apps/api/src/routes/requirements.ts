import type { IncomingMessage, ServerResponse } from "node:http";
import { randomUUID } from "node:crypto";
import type { DatabaseClient } from "@aslam-studio/database";

import { send, readJson, boundedText, optionalBoundedText, stringList, moneyCents, moneyString, clientIp, allowLogin, allowCustomerEnquiry, UUID_RE } from "../http.js";
import { requirePermission, SESSION_COOKIE, SESSION_TTL_MS, type AuthContext } from "../auth.js";

export type HandlerContext = {
  database: DatabaseClient;
  request: IncomingMessage;
  response: ServerResponse;
  url: URL;
  requestId: string;
  auth: AuthContext | null;
};

export async function handleRequirements(ctx: HandlerContext): Promise<boolean> {
  const { database, request, response, url, requestId } = ctx;
    const auth = ctx.auth!;
  const requirementRoute = url.pathname.match(/^\/admin\/customer-enquiries\/([0-9a-f-]{36})\/requirements$/i);
    if (!(requirementRoute && (request.method === "GET" || request.method === "POST"))) return false;
    const enquiryId = requirementRoute[1]!;
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(enquiryId)) {
      send(response, 400, { error: "Invalid enquiry ID." });
      return true;
    }
    const permission = request.method === "GET" ? "customer-requirements:read" : "customer-requirements:manage";
    if (!requirePermission(auth, permission)) {
      send(response, 403, { error: "Insufficient permission." });
      return true;
    }
    const enquiry = await database.customerEnquiry.findUnique({ where: { id: enquiryId }, select: { id: true } });
    if (!enquiry) {
      send(response, 404, { error: "Customer enquiry not found." });
      return true;
    }
    if (request.method === "GET") {
      const revisions = await database.customerRequirement.findMany({
        where: { enquiryId }, orderBy: { revision: "desc" }
      });
      send(response, 200, { requirements: revisions });
      return true;
    }
    const body = await readJson(request);
    const projectOverview = boundedText(body.projectOverview, 10, 10_000);
    const businessGoals = stringList(body.businessGoals);
    const functionalRequirements = stringList(body.functionalRequirements);
    const nonFunctionalRequirements = stringList(body.nonFunctionalRequirements);
    const integrations = stringList(body.integrations);
    const acceptanceCriteria = stringList(body.acceptanceCriteria);
    const requestedAiProviders = stringList(body.requestedAiProviders, 20, 120);
    const hostingPreferences = stringList(body.hostingPreferences, 20, 120);
    const constraints = optionalBoundedText(body.constraints, 5_000);
    const assumptions = optionalBoundedText(body.assumptions, 5_000);
    const dataClassification = optionalBoundedText(body.dataClassification, 120);
    if (!projectOverview || !businessGoals || !functionalRequirements || !nonFunctionalRequirements ||
        !integrations || !acceptanceCriteria || !requestedAiProviders || !hostingPreferences ||
        constraints === undefined || assumptions === undefined || dataClassification === undefined) {
      send(response, 400, { error: "Invalid requirements. Provide a 10-10000 character overview and valid bounded lists/text fields." });
      return true;
    }
    const created = await database.$transaction(async (tx) => {
      const latest = await tx.customerRequirement.findFirst({
        where: { enquiryId }, orderBy: { revision: "desc" }, select: { revision: true }
      });
      const revision = (latest?.revision ?? 0) + 1;
      await tx.customerRequirement.updateMany({
        where: { enquiryId, status: "CURRENT" }, data: { status: "SUPERSEDED" }
      });
      const record = await tx.customerRequirement.create({
        data: {
          enquiryId, revision, createdByUserId: auth.userId, projectOverview,
          businessGoals, functionalRequirements, nonFunctionalRequirements,
          integrations, constraints, assumptions, acceptanceCriteria,
          requestedAiProviders, hostingPreferences, dataClassification
        }
      });
      await tx.auditEvent.create({
        data: {
          actorType: "USER", actorUserId: auth.userId,
          action: "customer_requirements.revision_created",
          entityType: "customer_requirement", entityId: record.id, requestId,
          metadata: { enquiryId, revision }
        }
      });
      await tx.outboxEvent.create({
        data: {
          eventKey: randomUUID(), eventType: "customer.requirements.revision_created",
          aggregateType: "customer_enquiry", aggregateId: enquiryId,
          payload: { enquiryId, requirementId: record.id, revision }
        }
      });
      return record;
    });
    send(response, 201, { requirement: created });
    return true;
}

