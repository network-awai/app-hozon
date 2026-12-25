// How long a share lasts unless the person chooses otherwise (AWAI-3992), as input of `evaluateDesignDecision`
// in com-junkawasaki/west-manifest docs/process-cycle/ontology/design-decision-policy.mts.
// The weights come from that policy. Totals and reasons: awai-3992-share-term.md.
const features = { physicalPresence: false, legalOrContract: false, realMoney: false, thirdPartyImpact: false };
const criteria = ["verified-goal-throughput", "reversibility", "canonical-source-alignment", "impact-containment", "operational-simplicity", "cost-performance"] as const;
type Row = readonly [id: string, title: string, scores: readonly [number, number, number, number, number, number], evidence: string];
const rows: readonly Row[] = [
  ["days-30", "30 days is set; 7, 90 and 365 can be chosen", [8, 9, 9, 7, 9, 8], "HOKAN-1.1 asks for an end; one choice on the screen; a forgotten share ends within a month"],
  ["days-7", "7 days is set; longer can be chosen", [6, 9, 9, 9, 7, 7], "HOKAN-1.1; ordinary work that lasts longer than a week needs a second share"],
  ["days-365", "365 days is set; shorter can be chosen", [7, 7, 7, 3, 9, 8], "HOKAN-1.1 holds, but a forgotten share stays open for a year"],
  ["ask-always", "Nothing is set; the person must choose each time", [6, 9, 8, 8, 5, 6], "HOKAN-1.1; one more required step for every share"],
  ["no-end", "No end, as before", [2, 6, 0, 1, 9, 8], "docs/hokan-rules.md, HOKAN-1.1: refused by the rule"],
];
export const decisions = [{
  decisionId: "awai-3992.share-term", question: "When does a share end unless the person chooses otherwise?", scope: "codex:AWAI-3992", criteriaSetId: "design-default@2026-12-18.2",
  options: rows.map(([id, title]) => ({ id, title, gate: { features } })),
  scores: rows.flatMap(([optionId, , scores, evidence]) => criteria.map((criterionId, i) => ({ optionId, criterionId, score: scores[i]!, evidence: [evidence] }))),
  hold: false, observedAt: "2026-12-25T04:00:00Z", secretsLogged: false, mutatesPort8788: false,
}] as const;
