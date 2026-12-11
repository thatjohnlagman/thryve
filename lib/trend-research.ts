export interface NormalizedDetailedResearch {
  market_need?: string
  key_metrics?: string[]
  competitive_advantage?: string
  regulatory_considerations?: string
  implementation_complexity?: string
  target_demographics?: string[]
  keyInsights: {
    summary: string
    interpretation: string
  }
  businessImpact: {
    customerSatisfactionIncrease: string
    revenueGrowthPotential: string
    marketCoverageExpansion: string
  }
  businessModel: {
    revenueModel: string
    keyCustomers: string[]
    valuePropositions: string[]
    keyPartnerships: string[]
    strategicAlignment: string
    risks: string[]
    riskMitigation: string[]
  }
  marketValidation: {
    targetMarketSize: string
    adoptionRate: string
    revenueOpportunity: string
  }
  competitiveAnalysis: {
    currentState: string
    competitivePosition: string
    marketPosition: string
    marketWindow: string
    competitors: string[]
  }
  implementationDetails: {
    technicalRequirements: string
    developmentTime: string
    investmentNeeded: string
    riskFactors: string[]
  }
  successMetrics: {
    targetKPIs: string[]
    pilotStrategy: string
    roiTimeline: string
  }
  supportingEvidence: {
    caseStudies: string[]
    localContext: string
    regulatory: string
  }
}

export interface NormalizeTrendContext {
  title?: string
  category?: string
  summary?: string
  interpretation?: string
}

function asNonEmptyString(val: unknown): string | undefined {
  if (typeof val !== "string") return undefined
  const trimmed = val.trim()
  return trimmed.length > 0 ? trimmed : undefined
}

function asStringArray(val: unknown): string[] | undefined {
  if (!Array.isArray(val)) return undefined
  const cleaned = val
    .map((item) => (typeof item === "string" ? item.trim() : ""))
    .filter((item) => item.length > 0)
  return cleaned.length > 0 ? cleaned : undefined
}

/**
 * Normalizes both full nested `detailed_research` payloads and legacy 6-field
 * (`market_need`, `key_metrics`, `competitive_advantage`, etc.) payloads so
 * existing and newly researched trends always populate every section of `TrendDetailsSheet`.
 */
export function normalizeDetailedResearch(
  raw: any,
  context: NormalizeTrendContext = {},
): NormalizedDetailedResearch {
  const input = raw && typeof raw === "object" ? raw : {}
  const title = asNonEmptyString(context.title) || "this trend"
  const category = asNonEmptyString(context.category) || "Technology"
  const seedSummary = asNonEmptyString(context.summary)
  const seedInterpretation = asNonEmptyString(context.interpretation)

  const marketNeed = asNonEmptyString(input.market_need)
  const keyMetrics = asStringArray(input.key_metrics)
  const competitiveAdvantage = asNonEmptyString(input.competitive_advantage)
  const regulatoryLegacy = asNonEmptyString(input.regulatory_considerations)
  const complexityLegacy = asNonEmptyString(input.implementation_complexity)
  const targetDemographics = asStringArray(input.target_demographics)

  const rawKeyInsights = input.keyInsights && typeof input.keyInsights === "object" ? input.keyInsights : {}
  const rawImpact = input.businessImpact && typeof input.businessImpact === "object" ? input.businessImpact : {}
  const rawModel = input.businessModel && typeof input.businessModel === "object" ? input.businessModel : {}
  const rawMarket =
    input.marketValidation && typeof input.marketValidation === "object" ? input.marketValidation : {}
  const rawComp =
    input.competitiveAnalysis && typeof input.competitiveAnalysis === "object" ? input.competitiveAnalysis : {}
  const rawImpl =
    input.implementationDetails && typeof input.implementationDetails === "object"
      ? input.implementationDetails
      : {}
  const rawMetrics =
    input.successMetrics && typeof input.successMetrics === "object" ? input.successMetrics : {}
  const rawEvidence =
    input.supportingEvidence && typeof input.supportingEvidence === "object" ? input.supportingEvidence : {}

  const summaryText =
    asNonEmptyString(rawKeyInsights.summary) ||
    marketNeed ||
    seedSummary ||
    `Strong user and enterprise demand is emerging around ${title} within ${category}.`

  const interpretationText =
    asNonEmptyString(rawKeyInsights.interpretation) ||
    competitiveAdvantage ||
    seedInterpretation ||
    `Product teams adopting ${title} can differentiate on workflow automation, usability, and measurable ROI.`

  const kpiList =
    asStringArray(rawMetrics.targetKPIs) ||
    keyMetrics || [
      "30%+ workflow efficiency gain",
      "Higher user activation and retention",
      "Faster time-to-value in core user journeys",
    ]

  const customerList =
    asStringArray(rawModel.keyCustomers) ||
    targetDemographics || [
      `${category} Product Teams`,
      "Digital-First SMBs & Startups",
      "Enterprise Operations & Analysts",
    ]

  const positionText =
    asNonEmptyString(rawComp.competitivePosition) ||
    asNonEmptyString(rawComp.marketPosition) ||
    competitiveAdvantage ||
    `Differentiates through purpose-built UX, faster deployment, and deeper automation for ${title}.`

  const regulatoryText =
    asNonEmptyString(rawEvidence.regulatory) ||
    regulatoryLegacy ||
    "Follow standard data privacy (GDPR/CCPA), auditability, and role-based access controls."

  const normalized: NormalizedDetailedResearch = {
    ...(marketNeed ? { market_need: marketNeed } : {}),
    ...(keyMetrics ? { key_metrics: keyMetrics } : {}),
    ...(competitiveAdvantage ? { competitive_advantage: competitiveAdvantage } : {}),
    ...(regulatoryLegacy ? { regulatory_considerations: regulatoryLegacy } : {}),
    ...(complexityLegacy ? { implementation_complexity: complexityLegacy } : {}),
    ...(targetDemographics ? { target_demographics: targetDemographics } : {}),
    keyInsights: {
      summary: summaryText,
      interpretation: interpretationText,
    },
    businessImpact: {
      customerSatisfactionIncrease:
        asNonEmptyString(rawImpact.customerSatisfactionIncrease) ||
        marketNeed ||
        seedSummary ||
        `Reduces manual friction and delivers faster, self-serve outcomes for ${customerList[0]}.`,
      revenueGrowthPotential:
        asNonEmptyString(rawImpact.revenueGrowthPotential) ||
        (keyMetrics?.[0]
          ? `Key benchmark: ${keyMetrics[0]} — supporting higher conversion, expansion, and tier upgrades.`
          : seedInterpretation ||
            `Unlocks recurring SaaS and usage-based expansion across ${category} accounts.`),
      marketCoverageExpansion:
        asNonEmptyString(rawImpact.marketCoverageExpansion) ||
        competitiveAdvantage ||
        `Expands reach into ${customerList.slice(0, 2).join(" and ")} segments seeking turnkey ${category} workflows.`,
    },
    businessModel: {
      revenueModel:
        asNonEmptyString(rawModel.revenueModel) ||
        `Tiered SaaS subscription with usage-based automation add-ons and enterprise SLAs tailored for ${category}.`,
      keyCustomers: customerList,
      valuePropositions:
        asStringArray(rawModel.valuePropositions) || [
          marketNeed || `Eliminates bottlenecks in ${title}`,
          competitiveAdvantage || `Faster deployment with built-in analytics and guardrails`,
          kpiList[0] || "Measurable productivity and retention lift",
        ],
      keyPartnerships:
        asStringArray(rawModel.keyPartnerships) || [
          "Cloud & AI model infrastructure providers",
          "Data warehouse & workflow integration partners",
          `${category} ecosystem & channel partners`,
        ],
      strategicAlignment:
        asNonEmptyString(rawModel.strategicAlignment) ||
        seedInterpretation ||
        `Positions the product team to capture high-retention ${category} workflows before incumbents modernize.`,
      risks:
        asStringArray(rawModel.risks) || [
          "Integration complexity with legacy user workflows",
          "AI output reliability, latency, and cost control at scale",
          "Data privacy, security, and compliance governance",
        ],
      riskMitigation:
        asStringArray(rawModel.riskMitigation) || [
          "Ship lightweight API/CSV connectors and human-in-the-loop review controls",
          "Use multi-model routing, caching, and deterministic validation checks",
          "Enforce encryption, PII redaction, and auditable access policies",
        ],
    },
    marketValidation: {
      targetMarketSize:
        asNonEmptyString(rawMarket.targetMarketSize) ||
        `Expanding addressable market across modern ${category} and automation-driven software teams.`,
      adoptionRate:
        asNonEmptyString(rawMarket.adoptionRate) ||
        keyMetrics?.[0] ||
        "Rapidly accelerating adoption among digital-native product and analytics teams.",
      revenueOpportunity:
        asNonEmptyString(rawMarket.revenueOpportunity) ||
        keyMetrics?.[1] ||
        "High willingness to pay where automation directly saves engineering or analyst hours.",
    },
    competitiveAnalysis: {
      currentState:
        asNonEmptyString(rawComp.currentState) ||
        marketNeed ||
        `Existing tools rely on fragmented dashboards and manual configuration rather than end-to-end execution.`,
      competitivePosition: positionText,
      marketPosition: asNonEmptyString(rawComp.marketPosition) || positionText,
      marketWindow:
        asNonEmptyString(rawComp.marketWindow) ||
        "Immediate 6–18 month window as teams transition from static reporting to agentic workflows.",
      competitors:
        asStringArray(rawComp.competitors) || [
          "Legacy workflow suites",
          "Point analytics dashboards",
          "In-house custom scripts",
        ],
    },
    implementationDetails: {
      technicalRequirements:
        asNonEmptyString(rawImpl.technicalRequirements) ||
        `Modular API layer, real-time telemetry/data ingestion, AI orchestration, and responsive web UI (${complexityLegacy || "Medium"} complexity).`,
      developmentTime:
        asNonEmptyString(rawImpl.developmentTime) ||
        (complexityLegacy === "High"
          ? "10–14 weeks for production rollout"
          : complexityLegacy === "Low"
            ? "3–5 weeks for initial MVP"
            : "6–8 weeks for core MVP & pilot"),
      investmentNeeded:
        asNonEmptyString(rawImpl.investmentNeeded) ||
        `${complexityLegacy || "Medium"} engineering lift (2–4 builders + cloud/AI API budget).`,
      riskFactors:
        asStringArray(rawImpl.riskFactors) || [
          "API rate limits & latency spikes",
          "Data quality & schema drift",
          "Security & access compliance",
        ],
    },
    successMetrics: {
      targetKPIs: kpiList,
      pilotStrategy:
        asNonEmptyString(rawMetrics.pilotStrategy) ||
        `Launch a 2–4 week pilot with ${customerList[0]} tracking activation, task completion speed, and retention.`,
      roiTimeline:
        asNonEmptyString(rawMetrics.roiTimeline) || "Expected positive ROI within 3–6 months of deployment.",
    },
    supportingEvidence: {
      caseStudies:
        asStringArray(rawEvidence.caseStudies) || [
          `${category} leaders adopting autonomous workflows report faster decision cycles and lower manual overhead.`,
          `Early-stage teams using rapid prototyping & live telemetry ship iterations in days instead of quarters.`,
        ],
      localContext:
        asNonEmptyString(rawEvidence.localContext) ||
        `Broad demand across both emerging digital-first markets and global ${category} enterprises seeking lean automation.`,
      regulatory: regulatoryText,
    },
  }

  return normalized
}
