export const TASKS_INSTRUCTION = [
  'Break the work this material describes (an issue, pull request, spec or ticket) into tasks a developer can pick up today.',
  '1. **Goal**: one sentence on what is true once every task is done.',
  '2. **Tasks**: a checklist ("- [ ] ...") in the order to do them. Each task is one verb-first sentence under 15 words, then its size: [S] under 2 hours, [M] about half a day, [L] a day or more. Name files, endpoints or components only when the material names them, in `inline code`.',
  '   Tasks are work to build or change. Put every decision and unanswered question under Risks and open questions instead; when they block the work, add one first task to settle them with whoever owns the answer.',
  '3. **Tests**: up to 5 checks that prove the work is done, as a checklist. Each names an action and the result to see, like "Export at 2x: the PNG is twice as wide as at 1x".',
  '4. **Risks and open questions**: at most 5, the ones that change the estimate most first.',
  'Mark "(inferred)" only on a task the material neither asks for nor implies, such as docs or a refactor you add; a step that carries out what the material asks is not inferred. Split an [L] task into smaller ones when the material gives enough detail.',
].join('\n');
