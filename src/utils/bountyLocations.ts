export const BOUNTY_REGION_OPTIONS = [
  'Global',
  'North America',
  'Western Europe',
  'East Europe',
  'CIS',
  'Central Asia',
  'Latin America',
  'Middle East & North Africa',
  'Sub-Saharan Africa',
  'Asia-Pacific',
  'South Asia',
] as const;

export const BOUNTY_LOCATION_OTHER_NONE = 'Other / None (with reasoning)';

export const BOUNTY_CITY_STATE_BY_REGION: Record<string, readonly string[]> = {
  Global: [
    'Worldwide — No geographic restriction',
    'Multi-country OECD / UN member states',
    'Low- and middle-income countries (LMICs)',
    BOUNTY_LOCATION_OTHER_NONE,
  ],
  'North America': [
    'United States — Nationwide / Federal',
    'United States — California',
    'United States — New York',
    'United States — Massachusetts',
    'United States — Texas',
    'Canada — Nationwide',
    'Canada — Ontario',
    'Canada — British Columbia',
    BOUNTY_LOCATION_OTHER_NONE,
  ],
  'Western Europe': [
    'European Union — EU-wide',
    'Germany — Berlin / Nationwide',
    'United Kingdom — London / UK-wide',
    'France — Paris / Nationwide',
    'Switzerland — Zurich / Geneva',
    'Netherlands — Amsterdam / Nationwide',
    BOUNTY_LOCATION_OTHER_NONE,
  ],
  'East Europe': [
    'East Europe — Regional consortium',
    'Poland — Warsaw / Nationwide',
    'Estonia — Tallinn / Nationwide',
    'Czechia — Prague / Nationwide',
    'Romania — Bucharest / Nationwide',
    'Ukraine — Kyiv / Nationwide',
    BOUNTY_LOCATION_OTHER_NONE,
  ],
  CIS: [
    'CIS — Regional program',
    'Kazakhstan — Astana / Almaty',
    'Armenia — Yerevan',
    'Azerbaijan — Baku',
    'Georgia — Tbilisi',
    BOUNTY_LOCATION_OTHER_NONE,
  ],
  'Central Asia': [
    'Central Asia — Regional program',
    'Kazakhstan — Astana / Almaty',
    'Uzbekistan — Tashkent',
    'Kyrgyzstan — Bishkek',
    'Tajikistan — Dushanbe',
    BOUNTY_LOCATION_OTHER_NONE,
  ],
  'Latin America': [
    'Latin America — Regional program',
    'Brazil — Sao Paulo / Nationwide',
    'Mexico — Mexico City / Nationwide',
    'Chile — Santiago / Nationwide',
    'Colombia — Bogota / Nationwide',
    BOUNTY_LOCATION_OTHER_NONE,
  ],
  'Middle East & North Africa': [
    'MENA — Regional program',
    'UAE — Dubai / Abu Dhabi',
    'Saudi Arabia — Riyadh / Nationwide',
    'Jordan — Amman / Nationwide',
    'Egypt — Cairo / Nationwide',
    BOUNTY_LOCATION_OTHER_NONE,
  ],
  'Sub-Saharan Africa': [
    'Sub-Saharan Africa — Regional program',
    'Kenya — Nairobi / Nationwide',
    'Nigeria — Lagos / Abuja',
    'South Africa — Cape Town / Johannesburg',
    'Ghana — Accra / Nationwide',
    BOUNTY_LOCATION_OTHER_NONE,
  ],
  'Asia-Pacific': [
    'Asia-Pacific — Regional program',
    'Singapore — Nationwide',
    'Japan — Tokyo / Nationwide',
    'South Korea — Seoul / Nationwide',
    'Australia — Sydney / Melbourne',
    BOUNTY_LOCATION_OTHER_NONE,
  ],
  'South Asia': [
    'South Asia — Regional program',
    'India — Bengaluru / Delhi / Nationwide',
    'Pakistan — Islamabad / Lahore',
    'Bangladesh — Dhaka / Nationwide',
    'Sri Lanka — Colombo / Nationwide',
    BOUNTY_LOCATION_OTHER_NONE,
  ],
};

export function getCityStateOptionsForRegion(regionChoice: string | undefined): readonly string[] {
  if (!regionChoice) return [BOUNTY_LOCATION_OTHER_NONE];
  return BOUNTY_CITY_STATE_BY_REGION[regionChoice] ?? [BOUNTY_LOCATION_OTHER_NONE];
}

export function formatBountyLocation(
  regionChoice: string | undefined,
  cityStateChoice: string | undefined,
  locationReasoning: string | undefined
): string {
  const cleanRegion = (regionChoice ?? '').trim();
  const cleanCity = (cityStateChoice ?? '').trim();
  const cleanReason = (locationReasoning ?? '').trim();
  if (!cleanRegion) return '';
  if (cleanCity === BOUNTY_LOCATION_OTHER_NONE) {
    const suffix = cleanReason ? `Other / None (${cleanReason})` : BOUNTY_LOCATION_OTHER_NONE;
    return `${cleanRegion} · ${suffix}`.slice(0, 160);
  }
  return cleanCity ? `${cleanRegion} · ${cleanCity}`.slice(0, 160) : cleanRegion.slice(0, 160);
}

export function parseBountyLocation(regionRaw: string | undefined): {
  regionChoice: string;
  cityStateChoice: string;
  locationReasoning: string;
} {
  const clean = (regionRaw ?? '').trim();
  if (!clean) return { regionChoice: '', cityStateChoice: '', locationReasoning: '' };
  const parts = clean.split(' · ');
  const regionCandidate = parts[0]?.trim() ?? '';
  if (!(BOUNTY_REGION_OPTIONS as readonly string[]).includes(regionCandidate)) {
    return { regionChoice: '', cityStateChoice: '', locationReasoning: '' };
  }
  const rest = parts.slice(1).join(' · ').trim();
  if (!rest) {
    return { regionChoice: regionCandidate, cityStateChoice: '', locationReasoning: '' };
  }
  if (rest === BOUNTY_LOCATION_OTHER_NONE) {
    return {
      regionChoice: regionCandidate,
      cityStateChoice: BOUNTY_LOCATION_OTHER_NONE,
      locationReasoning: '',
    };
  }
  const otherMatch = /^Other \/ None \((.+)\)$/.exec(rest);
  if (otherMatch) {
    return {
      regionChoice: regionCandidate,
      cityStateChoice: BOUNTY_LOCATION_OTHER_NONE,
      locationReasoning: otherMatch[1].trim(),
    };
  }
  const cityOptions = getCityStateOptionsForRegion(regionCandidate);
  return {
    regionChoice: regionCandidate,
    cityStateChoice: cityOptions.includes(rest) ? rest : '',
    locationReasoning: '',
  };
}
