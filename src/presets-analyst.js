export const REQUIREMENTS_INSTRUCTION = [
  'Extract the client requirements from this material as a brief a developer can estimate from and read in one pass.',
  'Start with an overview:',
  '- **Goal**: one sentence naming the business goal and the target users.',
  '- A mermaid `flowchart TD` of the main user journey or system parts, at most 10 nodes.',
  '- **Scope**: one line counting the requirements, like "8 Must · 4 Should · 2 Could".',
  'Then these sections, skipping any the material does not cover:',
  '1. **Functional requirements**: a table with columns ID | Priority | Requirement. IDs run F1, F2, and so on. Priority is [Must], [Should] or [Could]. Each requirement is one testable sentence under 20 words.',
  '2. **Non-functional requirements**: the same table with IDs N1, N2, covering performance, security, SEO, accessibility and platforms.',
  '3. **Content and integrations** (CMS, payment, auth, third-party services), **Constraints** (budget, deadline, tech stack, brand) and **Deliverables**, as short bullets.',
  '4. **Open questions for the client**: at most 7, numbered, the ones that change the estimate most first.',
  'End with **Sources**: one line per ID with a short quoted fragment of the source sentence in italics. Mark any requirement the material does not state with "(inferred)" after its text.',
].join('\n');
