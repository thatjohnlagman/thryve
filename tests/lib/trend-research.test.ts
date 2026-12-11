import { describe, expect, it } from "vitest"
import { normalizeDetailedResearch } from "@/lib/trend-research"

describe("lib/trend-research normalizeDetailedResearch", () => {
  it("hydrates full nested sections from legacy 6-field research so existing trends render cleanly", () => {
    const legacy = {
      market_need: "Fintech builders need safe synthetic datasets for compliance testing.",
      key_metrics: ["45% faster QA cycles", "$4.2B compliance testing market"],
      competitive_advantage: "Multi-agent scenario generation without PII exposure.",
      regulatory_considerations: "GDPR, PCI-DSS, and PSD2 synthetic masking.",
      implementation_complexity: "High",
      target_demographics: ["Fintech compliance leads", "Platform engineers"],
    }

    const res = normalizeDetailedResearch(legacy, {
      title: "Autonomous Synthetic Data Generators",
      category: "Fintech",
      summary: "Seed summary",
      interpretation: "Seed interpretation",
    })

    expect(res.businessImpact.customerSatisfactionIncrease).toContain("safe synthetic datasets")
    expect(res.businessImpact.revenueGrowthPotential).toContain("45% faster QA cycles")
    expect(res.businessImpact.marketCoverageExpansion).toContain("Multi-agent scenario generation")
    expect(res.businessModel.keyCustomers).toEqual(["Fintech compliance leads", "Platform engineers"])
    expect(res.competitiveAnalysis.competitors.length).toBeGreaterThan(0)
    expect(res.implementationDetails.developmentTime).toContain("10–14 weeks")
    expect(res.supportingEvidence.regulatory).toContain("GDPR")
    expect(res.successMetrics.targetKPIs).toEqual(["45% faster QA cycles", "$4.2B compliance testing market"])
  })

  it("preserves full nested camelCase AI output when present", () => {
    const rich = {
      keyInsights: {
        summary: "AI-researched insight summary.",
        interpretation: "AI-researched strategic implication.",
      },
      businessImpact: {
        customerSatisfactionIncrease: "+35% CSAT improvement",
        revenueGrowthPotential: "+28% ARR expansion",
        marketCoverageExpansion: "Reaches mid-market SaaS buyers",
      },
      businessModel: {
        revenueModel: "Usage-tiered SaaS",
        keyCustomers: ["Mid-market SaaS"],
        valuePropositions: ["Zero setup"],
        keyPartnerships: ["Snowflake"],
        strategicAlignment: "Core workflow hub",
        risks: ["Latency"],
        riskMitigation: ["Edge caching"],
      },
      marketValidation: {
        targetMarketSize: "$12B TAM",
        adoptionRate: "42% CAGR",
        revenueOpportunity: "$50M ARR",
      },
      competitiveAnalysis: {
        currentState: "Manual exports",
        competitivePosition: "Real-time agent loop",
        marketWindow: "12 months",
        competitors: ["Legacy BI"],
      },
      implementationDetails: {
        technicalRequirements: "REST + vector store",
        developmentTime: "4 weeks",
        investmentNeeded: "Small squad",
        riskFactors: ["API quotas"],
      },
      successMetrics: {
        targetKPIs: ["Activation > 60%"],
        pilotStrategy: "Design partner beta",
        roiTimeline: "2 months",
      },
      supportingEvidence: {
        caseStudies: ["Acme Corp cut onboarding by 50%"],
        localContext: "Strong global cloud adoption",
        regulatory: "SOC2 Type II",
      },
    }

    const res = normalizeDetailedResearch(rich, { title: "Test", category: "SaaS" })
    expect(res.businessImpact.revenueGrowthPotential).toBe("+28% ARR expansion")
    expect(res.marketValidation.targetMarketSize).toBe("$12B TAM")
    expect(res.supportingEvidence.caseStudies).toEqual(["Acme Corp cut onboarding by 50%"])
    expect(res.keyInsights.summary).toBe("AI-researched insight summary.")
  })
})
