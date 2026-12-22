// Shared catalog constants used by the API and the seed data.

export const TRIAL_DAYS = 30;

export const LANGUAGES = [
  { code: 'en', label: 'English', native: 'English', dir: 'ltr' },
  { code: 'ar', label: 'Arabic', native: 'العربية', dir: 'rtl' },
  { code: 'hi', label: 'Hindi', native: 'हिन्दी', dir: 'ltr' },
  { code: 'ur', label: 'Urdu', native: 'اردو', dir: 'rtl' },
  { code: 'es', label: 'Spanish', native: 'Español', dir: 'ltr' },
  { code: 'fr', label: 'French', native: 'Français', dir: 'ltr' },
  { code: 'zh', label: 'Chinese', native: '中文', dir: 'ltr' },
  { code: 'ja', label: 'Japanese', native: '日本語', dir: 'ltr' },
];

export const REGIONS = ['Remote', 'Middle East', 'Europe', 'Asia', 'Africa', 'Americas', 'Oceania'];

export const WORK_MODES = ['onsite', 'hybrid', 'remote'];
export const JOB_TYPES = ['full-time', 'part-time', 'contract', 'freelance', 'internship'];

export const CATEGORIES = [
  { name: 'Technology & IT', icon: 'code', tone: 'blue' },
  { name: 'AI & Data', icon: 'sparkles', tone: 'violet' },
  { name: 'Engineering', icon: 'gear', tone: 'yellow' },
  { name: 'Healthcare & Nursing', icon: 'heartPulse', tone: 'coral' },
  { name: 'Construction & Real Estate', icon: 'building', tone: 'sky' },
  { name: 'Oil, Gas & Energy', icon: 'flame', tone: 'coral' },
  { name: 'Logistics & Supply Chain', icon: 'truck', tone: 'blue' },
  { name: 'Sales & Business Development', icon: 'target', tone: 'mint' },
  { name: 'Marketing & Growth', icon: 'megaphone', tone: 'pink' },
  { name: 'Finance & Accounting', icon: 'calculator', tone: 'yellow' },
  { name: 'Human Resources', icon: 'users', tone: 'violet' },
  { name: 'Customer Support & Admin', icon: 'headset', tone: 'blue' },
  { name: 'Education & Training', icon: 'book', tone: 'mint' },
  { name: 'Legal & Compliance', icon: 'scale', tone: 'sky' },
  { name: 'Design & Creative', icon: 'palette', tone: 'pink' },
  { name: 'Manufacturing & Production', icon: 'factory', tone: 'yellow' },
  { name: 'Hospitality & Tourism', icon: 'bell', tone: 'coral' },
  { name: 'Food & Beverage', icon: 'cup', tone: 'coral' },
  { name: 'Retail & E-commerce', icon: 'bag', tone: 'violet' },
  { name: 'Transport & Drivers', icon: 'bus', tone: 'blue' },
  { name: 'Security & Safety', icon: 'shield', tone: 'mint' },
  { name: 'Government & Public Sector', icon: 'landmark', tone: 'sky' },
  { name: 'Nonprofit & Social Work', icon: 'hands', tone: 'pink' },
  { name: 'Science & Research', icon: 'flask', tone: 'violet' },
  { name: 'Media & Communication', icon: 'mic', tone: 'coral' },
  { name: 'Skilled Trades', icon: 'wrench', tone: 'yellow' },
  { name: 'Telecom', icon: 'signal', tone: 'blue' },
  { name: 'Aviation & Maritime', icon: 'plane', tone: 'sky' },
  { name: 'Writing & Translation', icon: 'pen', tone: 'mint' },
  { name: 'Consulting & Strategy', icon: 'compass', tone: 'violet' },
  { name: 'Agriculture & Environment', icon: 'leaf', tone: 'lime' },
  { name: 'Sports, Beauty & Wellness', icon: 'dumbbell', tone: 'pink' },
  { name: 'Procurement & Quality', icon: 'clipboard', tone: 'yellow' },
  { name: 'Insurance', icon: 'umbrella', tone: 'mint' },
  { name: 'Facilities & Cleaning', icon: 'spray', tone: 'blue' },
  { name: 'Mining & Metals', icon: 'gem', tone: 'coral' },
];

export const CATEGORY_NAMES = CATEGORIES.map((c) => c.name);

export const COUNTRY_GROUPS = {
  'Middle East': ['Saudi Arabia', 'United Arab Emirates', 'Qatar', 'Kuwait', 'Oman', 'Bahrain', 'Jordan', 'Lebanon'],
  Europe: ['United Kingdom', 'Germany', 'France', 'Spain', 'Netherlands', 'Ireland', 'Poland', 'Switzerland', 'Sweden', 'Italy', 'Portugal', 'Turkey', 'Norway', 'Denmark', 'Finland', 'Belgium', 'Austria', 'Czechia', 'Romania', 'Greece', 'Ukraine'],
  Asia: ['India', 'China', 'Japan', 'Singapore', 'Malaysia', 'Vietnam', 'Thailand', 'South Korea', 'Indonesia', 'Philippines', 'Pakistan', 'Bangladesh', 'Sri Lanka', 'Nepal', 'Kazakhstan', 'Taiwan', 'Hong Kong'],
  Africa: ['Kenya', 'Nigeria', 'Egypt', 'Morocco', 'South Africa', 'Ghana', 'Ethiopia', 'Tanzania', 'Uganda', 'Tunisia', 'Algeria', 'Rwanda'],
  Americas: ['United States', 'Canada', 'Mexico', 'Brazil', 'Chile', 'Argentina', 'Colombia', 'Peru', 'Costa Rica', 'Panama'],
  Oceania: ['Australia', 'New Zealand', 'Fiji', 'Papua New Guinea'],
  Remote: ['Global'],
};

export const COUNTRY_REGIONS = Object.fromEntries(
  Object.entries(COUNTRY_GROUPS).flatMap(([region, countries]) => countries.map((c) => [c, region])),
);

export const COUNTRIES = Object.keys(COUNTRY_REGIONS);

export const CURRENCIES = [
  'USD', 'EUR', 'GBP', 'SAR', 'AED', 'QAR', 'KWD', 'OMR', 'BHD', 'CAD', 'AUD', 'NZD', 'JPY', 'CNY', 'SGD', 'MYR',
  'INR', 'PKR', 'BDT', 'LKR', 'KRW', 'THB', 'VND', 'IDR', 'PHP', 'TRY', 'PLN', 'CHF', 'SEK', 'NOK', 'DKK', 'CZK',
  'RON', 'MAD', 'EGP', 'ZAR', 'KES', 'NGN', 'GHS', 'TZS', 'UGX', 'RWF', 'BRL', 'MXN', 'CLP', 'ARS', 'COP', 'PEN',
  'CRC', 'PAB',
];

export const PLANS = {
  seeker: {
    monthly: { price: 9, label: 'Seeker Premium · Monthly' },
    yearly: { price: 79, label: 'Seeker Premium · Yearly' },
  },
  hiring: {
    monthly: { price: 39, label: 'Hiring Pro · Monthly' },
    yearly: { price: 299, label: 'Hiring Pro · Yearly' },
  },
};

export const APPLICATION_STATUSES = ['submitted', 'reviewing', 'shortlisted', 'interview', 'offer', 'rejected'];
