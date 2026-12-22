// Sample global listings for the AtlasHire early preview.
// All companies, roles and salary ranges below are fictional sample data.
// They exist to show the product flow and are marked as "sample" in the UI.

import { COUNTRY_REGIONS, REGIONS } from './catalog.mjs';

const CLUSTER = {
  'Technology & IT': 'tech',
  'AI & Data': 'tech',
  'Telecom': 'tech',
  'Engineering': 'engineering',
  'Construction & Real Estate': 'engineering',
  'Oil, Gas & Energy': 'engineering',
  'Mining & Metals': 'engineering',
  'Manufacturing & Production': 'industrial',
  'Skilled Trades': 'industrial',
  'Facilities & Cleaning': 'industrial',
  'Logistics & Supply Chain': 'industrial',
  'Transport & Drivers': 'industrial',
  'Security & Safety': 'industrial',
  'Aviation & Maritime': 'industrial',
  'Healthcare & Nursing': 'healthcare',
  'Sales & Business Development': 'business',
  'Marketing & Growth': 'business',
  'Finance & Accounting': 'business',
  'Human Resources': 'business',
  'Consulting & Strategy': 'business',
  'Procurement & Quality': 'business',
  'Insurance': 'business',
  'Customer Support & Admin': 'support',
  'Legal & Compliance': 'public',
  'Government & Public Sector': 'public',
  'Nonprofit & Social Work': 'public',
  'Science & Research': 'public',
  'Agriculture & Environment': 'primary',
  'Education & Training': 'education',
  'Design & Creative': 'creative',
  'Writing & Translation': 'creative',
  'Media & Communication': 'creative',
  'Hospitality & Tourism': 'service',
  'Food & Beverage': 'service',
  'Retail & E-commerce': 'service',
  'Sports, Beauty & Wellness': 'service',
};

const DUTIES = {
  tech: [
    'Build and ship reliable work that meets clear quality standards.',
    'Work with product, design and delivery teammates every week.',
    'Review work, share feedback and improve how the team delivers.',
  ],
  engineering: [
    'Plan work safely and keep it on schedule and on budget.',
    'Inspect quality and solve problems before they grow.',
    'Coordinate with site teams, suppliers and client contacts.',
  ],
  industrial: [
    'Run daily operations to agreed safety and quality targets.',
    'Train and support the team on standard work routines.',
    'Track output, report issues and drive practical fixes.',
  ],
  healthcare: [
    'Deliver safe, respectful care that follows current standards.',
    'Keep clear records and communicate well with patients and families.',
    'Work with the wider team to improve daily outcomes.',
  ],
  business: [
    'Own clear targets and report progress every week.',
    'Understand customer needs and turn them into practical plans.',
    'Work across teams to remove blockers and close gaps.',
  ],
  support: [
    'Solve customer and team requests quickly and politely.',
    'Keep records accurate and follow every case through to closure.',
    'Spot repeated problems and suggest simple improvements.',
  ],
  education: [
    'Plan and deliver clear, engaging learning sessions.',
    'Track learner progress and give useful, timely feedback.',
    'Work with families and colleagues to support each learner.',
  ],
  creative: [
    'Turn a clear brief into strong, on-brand work.',
    'Present ideas, take feedback and refine quickly.',
    'Keep files, timelines and handovers tidy.',
  ],
  service: [
    'Create a clean, safe and welcoming experience for every guest.',
    'Follow brand and safety standards without shortcuts.',
    'Support teammates during busy periods and solve issues fast.',
  ],
  public: [
    'Research, draft and present clear, evidence-based advice.',
    'Manage records and follow rules, deadlines and reporting duties.',
    'Coordinate with partners and share progress openly.',
  ],
  primary: [
    'Carry out daily work safely, on time and to standard.',
    'Keep equipment, records and workspaces in good condition.',
    'Report problems early and work well with the wider team.',
  ],
};

const COMPANY_TONES = ['blue', 'coral', 'mint', 'violet', 'yellow', 'pink', 'sky', 'lime'];

export function companyTone(name) {
  let hash = 0;
  for (const ch of String(name)) hash = (hash * 31 + ch.codePointAt(0)) >>> 0;
  return COMPANY_TONES[hash % COMPANY_TONES.length];
}

export function buildDescription(summary, category, skills) {
  const duties = DUTIES[CLUSTER[category]] || DUTIES.primary;
  const skillLine = skills.slice(0, 3).join(', ');
  return [
    summary,
    '',
    "What you'll do",
    ...duties.map((d) => `• ${d}`),
    '',
    "What you'll bring",
    `• Strong skills in ${skillLine}`,
    '• Clear communication and a reliable, team-first approach',
    '• Care for quality, safety and deadlines',
  ].join('\n');
}

function j(title, company, country, city, category, mode, type, min, max, currency, period, skills, summary, featured = 0) {
  const region = mode === 'remote' ? 'Remote' : (COUNTRY_REGIONS[country] || 'Europe');
  if (!REGIONS.includes(region)) throw new Error(`Unknown region for ${country}`);
  return {
    title,
    company_name: company,
    country,
    city,
    region,
    work_mode: mode,
    job_type: type,
    category,
    salary_min: min,
    salary_max: max,
    currency,
    salary_period: period,
    description: buildDescription(summary, category, skills),
    skills,
    benefits: [
      'Learning and development budget',
      'Supportive, global team',
      'Clear path for growth',
      mode === 'remote' ? 'Work from anywhere' : 'Flexible working where the role allows',
    ],
    featured,
    company_tone: companyTone(company),
  };
}

export const SEED_JOBS = [
  // 1. Technology & IT
  j('Senior Frontend Engineer', 'Northstar Labs', 'United Kingdom', 'London', 'Technology & IT', 'hybrid', 'full-time', 75000, 95000, 'GBP', 'year', ['React', 'TypeScript', 'Accessibility'], 'Build fast, accessible products used by teams across Europe and beyond.', 1),
  j('Backend Engineer', 'Lumen Systems', 'Germany', 'Berlin', 'Technology & IT', 'hybrid', 'full-time', 65000, 85000, 'EUR', 'year', ['Node.js', 'SQL', 'API design'], 'Design reliable services that power a growing B2B platform.'),
  // 2. AI & Data
  j('Data Scientist', 'Mira AI', 'United Arab Emirates', 'Dubai', 'AI & Data', 'onsite', 'full-time', 18000, 26000, 'AED', 'month', ['Python', 'Machine learning', 'SQL'], 'Turn messy business data into models and decisions that move the numbers.', 1),
  j('Machine Learning Engineer', 'Hikari Intelligence', 'Japan', 'Tokyo', 'AI & Data', 'hybrid', 'full-time', 9000000, 13000000, 'JPY', 'year', ['Python', 'PyTorch', 'MLOps'], 'Take models from notebook to dependable production service.'),
  // 3. Engineering
  j('Mechanical Engineer', 'Sahara Industrial', 'Saudi Arabia', 'Dammam', 'Engineering', 'onsite', 'full-time', 9000, 14000, 'SAR', 'month', ['AutoCAD', 'Maintenance planning', 'Safety'], 'Keep production equipment reliable in a fast-moving industrial plant.'),
  j('Civil Engineer', 'Gulf Axis Contracting', 'Qatar', 'Doha', 'Engineering', 'onsite', 'full-time', 12000, 18000, 'QAR', 'month', ['Structural design', 'Project planning', 'Quality control'], 'Deliver commercial builds safely, on time and to specification.'),
  // 4. Healthcare & Nursing
  j('Registered Nurse', 'Cedar Health', 'Ireland', 'Dublin', 'Healthcare & Nursing', 'onsite', 'full-time', 42000, 55000, 'EUR', 'year', ['Patient care', 'Clinical records', 'Teamwork'], 'Join a supportive hospital team focused on safe, kind patient care.', 1),
  j('Physiotherapist', 'Reem Rehab', 'United Arab Emirates', 'Abu Dhabi', 'Healthcare & Nursing', 'onsite', 'full-time', 12000, 18000, 'AED', 'month', ['Assessment', 'Rehabilitation', 'Patient education'], 'Help patients recover movement and return to daily life.'),
  // 5. Construction & Real Estate
  j('Site Supervisor', 'Najd Build', 'Saudi Arabia', 'Riyadh', 'Construction & Real Estate', 'onsite', 'full-time', 8000, 12000, 'SAR', 'month', ['Site coordination', 'Team leadership', 'Safety compliance'], 'Lead daily site work, coordinate crews and keep quality high.', 1),
  j('Property Manager', 'Casa Viva', 'Spain', 'Madrid', 'Construction & Real Estate', 'onsite', 'full-time', 34000, 44000, 'EUR', 'year', ['Tenant relations', 'Budgeting', 'Vendor management'], 'Keep a portfolio of residential buildings running smoothly.'),
  // 6. Oil, Gas & Energy
  j('HSE Officer', 'Sahara Energy', 'Saudi Arabia', 'Jubail', 'Oil, Gas & Energy', 'onsite', 'full-time', 11000, 16000, 'SAR', 'month', ['Risk assessment', 'Incident investigation', 'HSE reporting'], 'Protect people and the environment on a live energy site.'),
  j('Solar Project Manager', 'Noor Power', 'Morocco', 'Casablanca', 'Oil, Gas & Energy', 'hybrid', 'full-time', 240000, 320000, 'MAD', 'year', ['Project management', 'Solar PV', 'Stakeholder communication'], 'Lead solar projects from approval through safe handover.'),
  // 7. Logistics & Supply Chain
  j('Warehouse Supervisor', 'Red Sea Logistics', 'Saudi Arabia', 'Jeddah', 'Logistics & Supply Chain', 'onsite', 'full-time', 7000, 10000, 'SAR', 'month', ['Inventory control', 'Team leadership', 'WMS'], 'Run a busy warehouse shift with accurate stock and clean safety records.', 1),
  j('Supply Chain Planner', 'Delta Flow', 'Netherlands', 'Rotterdam', 'Logistics & Supply Chain', 'hybrid', 'full-time', 55000, 70000, 'EUR', 'year', ['Demand planning', 'Excel', 'ERP'], 'Balance stock, cost and service across European routes.'),
  // 8. Sales & Business Development
  j('Account Executive', 'Brightline SaaS', 'United States', 'New York', 'Sales & Business Development', 'hybrid', 'full-time', 90000, 120000, 'USD', 'year', ['B2B sales', 'CRM', 'Negotiation'], 'Own a pipeline of growing companies and close new annual contracts.', 1),
  j('Business Development Manager', 'Qimam Data', 'Saudi Arabia', 'Riyadh', 'Sales & Business Development', 'hybrid', 'full-time', 16000, 22000, 'SAR', 'month', ['Partnerships', 'Market research', 'Arabic', 'English'], 'Open new enterprise accounts across the Kingdom.'),
  // 9. Marketing & Growth
  j('Performance Marketing Manager', 'Tide & Co', 'Singapore', 'Singapore', 'Marketing & Growth', 'hybrid', 'full-time', 90000, 120000, 'SGD', 'year', ['Paid social', 'Analytics', 'Budget planning'], 'Run campaigns that turn attention into measurable revenue.'),
  j('Content Strategist', 'Northstar Labs', 'Global', 'Remote', 'Marketing & Growth', 'remote', 'full-time', 55000, 75000, 'USD', 'year', ['Content strategy', 'SEO', 'Editing'], 'Shape a clear content voice that helps customers understand our products.'),
  // 10. Finance & Accounting
  j('Financial Analyst', 'Doha Capital', 'Qatar', 'Doha', 'Finance & Accounting', 'onsite', 'full-time', 15000, 20000, 'QAR', 'month', ['Financial modelling', 'Excel', 'Reporting'], 'Build forecasts and clear reports that guide business decisions.'),
  j('Payroll Specialist', 'Vistula Services', 'Poland', 'Warsaw', 'Finance & Accounting', 'hybrid', 'full-time', 9000, 13000, 'PLN', 'month', ['Payroll', 'Compliance', 'Attention to detail'], 'Run accurate monthly payroll for a growing international team.'),
  // 11. Human Resources
  j('Talent Acquisition Partner', 'Mira AI', 'United Arab Emirates', 'Dubai', 'Human Resources', 'hybrid', 'full-time', 16000, 22000, 'AED', 'month', ['Recruiting', 'Interviewing', 'Employer branding'], 'Find and close great people across technical and commercial teams.'),
  j('HR Generalist', 'Sahara Industrial', 'Saudi Arabia', 'Khobar', 'Human Resources', 'onsite', 'full-time', 8000, 12000, 'SAR', 'month', ['Employee relations', 'Onboarding', 'HR policy'], 'Support managers and employees through every stage of the employee journey.'),
  // 12. Customer Support & Admin
  j('Customer Success Manager', 'Brightline SaaS', 'Global', 'Remote', 'Customer Support & Admin', 'remote', 'full-time', 50000, 65000, 'USD', 'year', ['Account management', 'SaaS', 'Communication'], 'Help customers get real value and stay for the long term.'),
  j('Bilingual Support Agent', 'Qimam Data', 'Saudi Arabia', 'Riyadh', 'Customer Support & Admin', 'hybrid', 'full-time', 6000, 8500, 'SAR', 'month', ['Arabic', 'English', 'Customer support'], 'Solve customer questions clearly in Arabic and English.'),
  // 13. Education & Training
  j('English Teacher', 'BrightPath Learning', 'China', 'Shanghai', 'Education & Training', 'onsite', 'full-time', 180000, 260000, 'CNY', 'year', ['English teaching', 'Lesson planning', 'Classroom management'], 'Help learners speak with confidence in a lively classroom.'),
  j('Training Coordinator', 'SkillUp Africa', 'Nigeria', 'Lagos', 'Education & Training', 'hybrid', 'full-time', 4800000, 7200000, 'NGN', 'year', ['Program coordination', 'Logistics', 'Reporting'], 'Coordinate trainers, venues and learners so every program runs well.'),
  // 14. Legal & Compliance
  j('Compliance Officer', 'Helvetia Trust', 'Switzerland', 'Zurich', 'Legal & Compliance', 'hybrid', 'full-time', 95000, 120000, 'CHF', 'year', ['Regulatory compliance', 'Risk control', 'Policy writing'], 'Keep policies and controls strong across a regulated business.'),
  j('Contracts Manager', 'Najd Build', 'Saudi Arabia', 'Riyadh', 'Legal & Compliance', 'onsite', 'full-time', 18000, 25000, 'SAR', 'month', ['Contract review', 'Negotiation', 'FIDIC'], 'Review and negotiate contracts for large construction projects.'),
  // 15. Design & Creative
  j('Product Designer', 'KiteStack', 'Global', 'Remote', 'Design & Creative', 'remote', 'full-time', 70000, 95000, 'USD', 'year', ['Figma', 'UX research', 'Prototyping'], 'Design simple, delightful product flows for a global user base.', 1),
  j('Brand Designer', 'Souq Social', 'United Arab Emirates', 'Dubai', 'Design & Creative', 'hybrid', 'full-time', 12000, 18000, 'AED', 'month', ['Brand identity', 'Adobe Creative Suite', 'Typography'], 'Create bold brand systems and campaign visuals for regional clients.'),
  // 16. Manufacturing & Production
  j('Production Supervisor', 'Sahara Industrial', 'Saudi Arabia', 'Dammam', 'Manufacturing & Production', 'onsite', 'full-time', 9000, 13000, 'SAR', 'month', ['Lean manufacturing', 'Team leadership', 'Quality control'], 'Lead a production line with a strong safety and quality record.'),
  j('Quality Engineer', 'Mekong Tech', 'Vietnam', 'Ho Chi Minh City', 'Manufacturing & Production', 'onsite', 'full-time', 300000000, 420000000, 'VND', 'year', ['Quality tools', 'Root cause analysis', 'Audits'], 'Find and fix quality risks before they reach the customer.'),
  // 17. Hospitality & Tourism
  j('Hotel Front Office Supervisor', 'Pearl Hospitality', 'United Arab Emirates', 'Dubai', 'Hospitality & Tourism', 'onsite', 'full-time', 7000, 9500, 'AED', 'month', ['Guest relations', 'Team leadership', 'Opera PMS'], 'Lead the front desk and make every guest feel welcome.'),
  j('Travel Experience Manager', 'Lotus Voyages', 'Thailand', 'Bangkok', 'Hospitality & Tourism', 'hybrid', 'full-time', 600000, 840000, 'THB', 'year', ['Tour operations', 'Supplier management', 'English'], 'Design and run smooth travel experiences for international guests.'),
  // 18. Food & Beverage
  j('Restaurant Manager', 'Bayt Restaurant Group', 'Saudi Arabia', 'Jeddah', 'Food & Beverage', 'onsite', 'full-time', 9000, 13000, 'SAR', 'month', ['Restaurant operations', 'Cost control', 'Team leadership'], 'Run a busy restaurant with great food, service and margins.'),
  j('Food Safety Specialist', 'Nile Foods', 'Egypt', 'Cairo', 'Food & Beverage', 'hybrid', 'full-time', 240000, 360000, 'EGP', 'year', ['HACCP', 'Auditing', 'Training'], 'Keep food safety systems strong across production and storage.'),
  // 19. Retail & E-commerce
  j('Store Manager', 'Atlas Retail', 'Saudi Arabia', 'Riyadh', 'Retail & E-commerce', 'onsite', 'full-time', 8000, 11000, 'SAR', 'month', ['Retail operations', 'Sales', 'Rostering'], 'Lead a flagship store, grow sales and develop a proud team.'),
  j('E-commerce Operations Lead', 'Cartly', 'United Arab Emirates', 'Dubai', 'Retail & E-commerce', 'hybrid', 'full-time', 14000, 19000, 'AED', 'month', ['E-commerce', 'Fulfilment', 'Analytics'], 'Keep online orders, stock and delivery promises on track.'),
  // 20. Transport & Drivers
  j('Heavy Truck Driver', 'Red Sea Logistics', 'Saudi Arabia', 'Dammam', 'Transport & Drivers', 'onsite', 'full-time', 5000, 7000, 'SAR', 'month', ['Heavy vehicle licence', 'Route planning', 'Safety'], 'Deliver freight safely and on time across the Eastern Province.'),
  j('Delivery Operations Supervisor', 'Parcel Lane', 'United Kingdom', 'Birmingham', 'Transport & Drivers', 'onsite', 'full-time', 32000, 38000, 'GBP', 'year', ['Fleet planning', 'Team leadership', 'Customer service'], 'Lead drivers and couriers through a busy daily delivery plan.'),
  // 21. Security & Safety
  j('Security Supervisor', 'Guardian Gulf', 'Qatar', 'Doha', 'Security & Safety', 'onsite', 'full-time', 7000, 9500, 'QAR', 'month', ['Security operations', 'Access control', 'Team leadership'], 'Lead a shift team and keep people and property safe.'),
  j('Fire Safety Officer', 'Sahara Energy', 'Saudi Arabia', 'Riyadh', 'Security & Safety', 'onsite', 'full-time', 10000, 14000, 'SAR', 'month', ['Fire safety', 'Emergency response', 'Inspections'], 'Own fire prevention, inspections and emergency readiness on site.'),
  // 22. Government & Public Sector
  j('Policy Analyst', 'Civic North', 'Canada', 'Ottawa', 'Government & Public Sector', 'hybrid', 'full-time', 72000, 92000, 'CAD', 'year', ['Policy research', 'Data analysis', 'Writing'], 'Turn evidence into clear policy advice for public leaders.'),
  j('Procurement Officer', 'Civic Bridge', 'Saudi Arabia', 'Riyadh', 'Government & Public Sector', 'onsite', 'full-time', 10000, 14000, 'SAR', 'month', ['Tendering', 'Supplier evaluation', 'Contract administration'], 'Run fair, transparent tenders and keep public contracts on track.'),
  // 23. Nonprofit & Social Work
  j('Program Coordinator', 'Tumaini Foundation', 'Kenya', 'Nairobi', 'Nonprofit & Social Work', 'hybrid', 'full-time', 1800000, 2600000, 'KES', 'year', ['Program management', 'Community engagement', 'Reporting'], 'Coordinate community programs and report the impact clearly.'),
  j('Social Worker', 'Open Door Trust', 'United Kingdom', 'Glasgow', 'Nonprofit & Social Work', 'onsite', 'full-time', 34000, 42000, 'GBP', 'year', ['Case management', 'Safeguarding', 'Empathy'], 'Support children and families with practical, compassionate help.'),
  // 24. Science & Research
  j('Clinical Research Associate', 'Lumen Bio', 'Germany', 'Munich', 'Science & Research', 'hybrid', 'full-time', 55000, 70000, 'EUR', 'year', ['GCP', 'Site monitoring', 'Clinical trials'], 'Monitor trial sites and keep clinical data accurate and safe.'),
  j('Research Scientist', 'Hikari Intelligence', 'Japan', 'Osaka', 'Science & Research', 'onsite', 'full-time', 7000000, 10000000, 'JPY', 'year', ['Python', 'Experimental design', 'Publications'], 'Explore new methods and turn findings into working prototypes.'),
  // 25. Media & Communication
  j('Communications Manager', 'Lumiere Media', 'France', 'Paris', 'Media & Communication', 'hybrid', 'full-time', 48000, 62000, 'EUR', 'year', ['Media relations', 'Copywriting', 'Crisis communication'], 'Tell a clear brand story across press, web and social channels.'),
  j('Video Editor', 'FrameHouse', 'Global', 'Remote', 'Media & Communication', 'remote', 'contract', 45000, 60000, 'USD', 'year', ['Premiere Pro', 'Motion graphics', 'Storytelling'], 'Cut short-form and long-form videos that hold attention.'),
  // 26. Skilled Trades
  j('Electrician', 'Sahara Industrial', 'Saudi Arabia', 'Dammam', 'Skilled Trades', 'onsite', 'full-time', 6000, 9000, 'SAR', 'month', ['Electrical maintenance', 'Fault finding', 'Safety'], 'Keep plant electrical systems safe, tested and running.'),
  j('HVAC Technician', 'Pearl Hospitality', 'United Arab Emirates', 'Dubai', 'Skilled Trades', 'onsite', 'full-time', 6000, 8500, 'AED', 'month', ['HVAC maintenance', 'Troubleshooting', 'Customer service'], 'Maintain cooling systems so guests stay comfortable.'),
  // 27. Telecom
  j('Network Engineer', 'Wasl Telecom', 'Saudi Arabia', 'Riyadh', 'Telecom', 'hybrid', 'full-time', 14000, 20000, 'SAR', 'month', ['Routing', 'Switching', 'Network security'], 'Design and support reliable enterprise networks.'),
  j('5G Field Engineer', 'SignalWorks', 'India', 'Hyderabad', 'Telecom', 'onsite', 'full-time', 900000, 1400000, 'INR', 'year', ['5G', 'RF testing', 'Site surveys'], 'Test and optimise new 5G sites across the region.'),
  // 28. Aviation & Maritime
  j('Cabin Crew', 'Crescent Air', 'Qatar', 'Doha', 'Aviation & Maritime', 'onsite', 'full-time', 9000, 13000, 'QAR', 'month', ['Customer service', 'Safety procedures', 'English'], 'Deliver safe, warm service on international flights.'),
  j('Port Operations Supervisor', 'Harbourline', 'Singapore', 'Singapore', 'Aviation & Maritime', 'onsite', 'full-time', 70000, 90000, 'SGD', 'year', ['Port operations', 'Safety', 'Shift planning'], 'Coordinate vessel and yard work in a busy port.'),
  // 29. Writing & Translation
  j('Arabic Translator', 'Lingua Bridge', 'Global', 'Remote', 'Writing & Translation', 'remote', 'contract', 40000, 55000, 'USD', 'year', ['Arabic', 'English', 'Localisation'], 'Translate product, legal and marketing text with care and accuracy.'),
  j('Technical Writer', 'Lumen Systems', 'Germany', 'Berlin', 'Writing & Translation', 'hybrid', 'full-time', 52000, 68000, 'EUR', 'year', ['Technical writing', 'Docs-as-code', 'English'], 'Turn complex software into clear guides that customers can follow.'),
  // 30. Consulting & Strategy
  j('Management Consultant', 'Meridian & Co', 'United Kingdom', 'London', 'Consulting & Strategy', 'hybrid', 'full-time', 70000, 95000, 'GBP', 'year', ['Problem solving', 'Financial analysis', 'Client communication'], 'Help leadership teams solve their hardest growth problems.'),
  j('Operations Consultant', 'Meridian & Co', 'Saudi Arabia', 'Riyadh', 'Consulting & Strategy', 'hybrid', 'full-time', 20000, 28000, 'SAR', 'month', ['Process improvement', 'Data analysis', 'Arabic', 'English'], 'Improve operating models for fast-growing regional businesses.'),
  // 31. Agriculture & Environment
  j('Farm Supervisor', 'Golden Grain Farms', 'Australia', 'Toowoomba', 'Agriculture & Environment', 'onsite', 'full-time', 75000, 95000, 'AUD', 'year', ['Crop production', 'Team leadership', 'WHS'], 'Lead daily farm work with a focus on safety and yield.'),
  j('Environmental Officer', 'Sahara Energy', 'Saudi Arabia', 'Jubail', 'Agriculture & Environment', 'onsite', 'full-time', 9000, 13000, 'SAR', 'month', ['Environmental monitoring', 'Compliance', 'Reporting'], 'Monitor emissions and keep environmental commitments on track.'),
  // 32. Sports, Beauty & Wellness
  j('Fitness Manager', 'Peak Wellness', 'United Arab Emirates', 'Dubai', 'Sports, Beauty & Wellness', 'onsite', 'full-time', 10000, 15000, 'AED', 'month', ['Personal training', 'Team leadership', 'Member experience'], 'Grow membership and lead a team of coaches.'),
  j('Spa Supervisor', 'Lotus Voyages', 'Thailand', 'Phuket', 'Sports, Beauty & Wellness', 'onsite', 'full-time', 420000, 540000, 'THB', 'year', ['Spa operations', 'Guest service', 'Team leadership'], 'Run a calm, five-star spa experience for every guest.'),
  // 33. Procurement & Quality
  j('Procurement Manager', 'Gulf Supply Co', 'United Arab Emirates', 'Dubai', 'Procurement & Quality', 'hybrid', 'full-time', 18000, 25000, 'AED', 'month', ['Sourcing', 'Supplier management', 'Negotiation'], 'Secure the right suppliers, prices and delivery terms.'),
  j('QA Auditor', 'Vistula Services', 'Poland', 'Warsaw', 'Procurement & Quality', 'hybrid', 'full-time', 11000, 15000, 'PLN', 'month', ['ISO 9001', 'Auditing', 'Process improvement'], 'Audit processes and drive fixes that last.'),
  // 34. Insurance
  j('Claims Specialist', 'NorthShield Insurance', 'Canada', 'Toronto', 'Insurance', 'hybrid', 'full-time', 58000, 72000, 'CAD', 'year', ['Claims handling', 'Customer service', 'Policy review'], 'Guide customers through claims with speed and fairness.'),
  j('Underwriter', 'NorthShield Insurance', 'United Kingdom', 'London', 'Insurance', 'hybrid', 'full-time', 45000, 60000, 'GBP', 'year', ['Risk assessment', 'Underwriting', 'Broker relations'], 'Assess risk and price policies with sound judgement.'),
  // 35. Facilities & Cleaning
  j('Facilities Manager', 'CleanLine Facilities', 'Saudi Arabia', 'Riyadh', 'Facilities & Cleaning', 'onsite', 'full-time', 9000, 13000, 'SAR', 'month', ['Facilities management', 'Vendor management', 'HSE'], 'Keep a large site clean, safe and fully operational.'),
  j('Operations Supervisor', 'CleanLine Facilities', 'Singapore', 'Singapore', 'Facilities & Cleaning', 'onsite', 'full-time', 55000, 70000, 'SGD', 'year', ['Cleaning operations', 'Rostering', 'Quality audits'], 'Lead cleaning teams and keep service quality high.'),
  // 36. Mining & Metals
  j('Mine Supervisor', 'Iron Ridge Mining', 'Australia', 'Perth', 'Mining & Metals', 'onsite', 'full-time', 130000, 165000, 'AUD', 'year', ['Mine operations', 'Safety leadership', 'Production planning'], 'Lead a production crew safely and hit daily targets.'),
  j('Metallurgist', 'Iron Ridge Mining', 'South Africa', 'Johannesburg', 'Mining & Metals', 'onsite', 'full-time', 720000, 960000, 'ZAR', 'year', ['Mineral processing', 'Lab testing', 'Process improvement'], 'Improve recovery and product quality through smart testing.'),
];
