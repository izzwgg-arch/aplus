# Agent handoff: writing ABA goals and assessment text

Last updated: 2026-12-24

**This repo is public.** Never put client names, initials, dates of birth,
diagnoses, scores or evaluation results in this file or anywhere else in the
repo. Client details stay in the chat and in the private documents. Ask the
user for them.

## What the work is

From a child's outside evaluation and the clinic's own forms, draft:

1. ABA goals
2. The evaluation report
3. The background section for the ABA assessment

A BCBA reviews everything before it is used.

## Goals

- Ask how many goals are wanted. The last request was for 20.
- One short line each, under a program name. Long goals with baselines and
  step-by-step targets were rejected as too long.
- Format: `Program: target, v/p`
  - `Executive Functioning: Follow a 3-step direction the first time he is told, v/p`
  - `Reciprocal Conversation: Keep a conversation going for 5 exchanges, v/p`
- Program names used: Behavior, Tantrum, Social Awareness, Reciprocal
  Conversation, Verbal Expression, Play Leisure, Executive Functioning,
  Self-Help. "Safety" and "Parent Training" were added and are not confirmed.
- Prompt codes: v/p verbal, g/p gestural, p/p physical. New goals start at v/p
  until the BCBA confirms the level.
- Mastery: 4 consecutive data points at 100%. Unopened goals are dated TBD.
- How reports turn goals into text: see "Tracker assessment reports" in `CLAUDE.md`.

## Evaluation report

- Use only the clinic's own headings: Background Information,
  Observations/testing, ASD Assessment Results, QNST-3, Fine/Gross motor
  skills, Balance/Proprioception/Vestibular, Auditory processing, Visual
  processing, Tactile sensitivities, Hemispherical deficiencies,
  Social/emotional/behavioral, Reflexes, Distraction/loading test, Language
  processing, Empathy test, Perception test, Hearing/Listening Test, Lab work,
  Nutritional deficiencies, Summary.
- Keep what parents reported separate from what the evaluator saw.
- Keep test sections short. Mark an untested section "Not yet tested."
- The letterhead comes from the clinic's Word sample report. Ask for the file.

## Assessment background

Short paragraphs: Background Information, Communication, Socialization,
Behavior, Adaptive Behavior, and the need for ABA. First name only in the prose.

## Checks

- Scanned forms have no text layer. Read the pages as images, and zoom in on
  circled scores before using them.
- Compare the sources with each other and list every conflict for the user.
- Check that the forms carry the child's name and a date, and that the name is
  spelled the same everywhere.
- Never make up results, baselines, percentages or dates.
- Movements described as involuntary are not reduction goals. Suggest the
  child's doctor.
