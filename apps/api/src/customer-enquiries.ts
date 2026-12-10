export type CustomerEnquiryInput = {
  name: string;
  contactEmail: string | null;
  contactPhone: string | null;
  companyName: string | null;
  projectType: string;
  requirements: string;
  requestedFeatures: string[];
};

export type CustomerEnquiryValidation =
  | { ok: true; value: CustomerEnquiryInput }
  | { ok: false; error: string };

function optionalText(value: unknown, maxLength: number): string | null | undefined {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string") return undefined;
  const normalized = value.trim();
  if (!normalized || normalized.length > maxLength) return undefined;
  return normalized;
}

export function validateCustomerEnquiry(body: Record<string, unknown>): CustomerEnquiryValidation {
  const name = optionalText(body.name, 120);
  const contactEmail = optionalText(body.contactEmail, 254);
  const contactPhone = optionalText(body.contactPhone, 40);
  const companyName = optionalText(body.companyName, 160);
  const projectType = optionalText(body.projectType, 80);
  const requirements = optionalText(body.requirements, 5_000);
  const requestedFeatures = body.requestedFeatures === undefined ? [] : body.requestedFeatures;

  if (name === undefined || !name || name.length < 2) {
    return { ok: false, error: "Name must contain 2-120 characters." };
  }
  if (contactEmail === undefined || contactPhone === undefined) {
    return { ok: false, error: "Contact details are invalid." };
  }
  if (!contactEmail && !contactPhone) {
    return { ok: false, error: "Provide an email address or phone number." };
  }
  if (contactEmail && (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contactEmail) || contactEmail.length > 254)) {
    return { ok: false, error: "A valid contact email is required." };
  }
  if (contactPhone && !/^\+?[0-9 ()-]{7,40}$/.test(contactPhone)) {
    return { ok: false, error: "A valid contact phone number is required." };
  }
  if (companyName === undefined) {
    return { ok: false, error: "Company name must be 160 characters or fewer." };
  }
  if (projectType === undefined || !projectType) {
    return { ok: false, error: "Project type is required and must be 80 characters or fewer." };
  }
  if (requirements === undefined || !requirements || requirements.length < 20) {
    return { ok: false, error: "Please describe the project in at least 20 characters." };
  }
  if (!Array.isArray(requestedFeatures) || requestedFeatures.length > 30 ||
      requestedFeatures.some((feature) => typeof feature !== "string" || feature.trim().length === 0 || feature.trim().length > 200)) {
    return { ok: false, error: "Requested features must be a list of up to 30 text items (200 characters each)." };
  }

  return {
    ok: true,
    value: {
      name,
      contactEmail,
      contactPhone,
      companyName,
      projectType,
      requirements,
      requestedFeatures: requestedFeatures.map((feature) => (feature as string).trim())
    }
  };
}
