# Child Safety: Google Play compliance notes (internal)

The public standards are at **https://kolab.com.np/child-safety**
(`web/src/pages/landing/content/ChildSafetyPage.tsx`). The safety features they rely on are
described in [UGC_SAFETY.md](UGC_SAFETY.md). These notes were last checked against the code on
2026-12-05.

> **Disclaimer.** The public standards and these notes are not legal advice. A qualified lawyer in
> Nepal must review them before Kolab states that it complies with any law or app-store policy.
> The Nepalese statutes cited on the page come from general knowledge. The lawyer should confirm
> the citations, and whether Nepal requires platforms to report CSAM.

**Play Console context.** Category: Social. Target audience: 16 and over. Child Safety Standards
declaration: submitted. Track: Closed testing (Alpha). Store listing name: "Kolab – Creator
Marketplace". The page uses this exact name, as Google requires.

---

## 1. Google Play Child Safety Standards: requirements that apply to Kolab

Sources: [answer/14747720](https://support.google.com/googleplay/android-developer/answer/14747720)
and [answer/14585136](https://support.google.com/googleplay/android-developer/answer/14585136)
(Child Endangerment). The policy covers Social, Dating, Anonymous Chat and Random Chat apps. Kolab
is declared as **Social**, so it is covered. Google states that "the presence or absence of child
users in your app is irrelevant to this policy."

| # | Google requirement | How Kolab meets it | Status |
|---|---|---|---|
| 1 | **Published standards** that explicitly prohibit CSAE. The page must be a public web page, load without errors, mention CSAE or child safety, and name the app or developer as on the store listing. | `/child-safety`: section 4 explicitly prohibits CSAE, and the page names "Kolab – Creator Marketplace" and the company. Linked from the website footer and listed in the sitemap. | ✅ Done once the page is deployed. Paste the URL into Play Console. |
| 2 | **In-app feedback mechanism** that users can reach without leaving the app (self-certified). | Report from profiles, events, competitions, entries, portfolio items, chat messages and deliverables; block users. | ✅ Built |
| 3 | **Address CSAM.** Take appropriate action, including removal, once Kolab knows about it, in line with the published standards and the law (self-certified). | Admins can remove or hide content and suspend or terminate accounts. The handling steps are in section 9. | ⚠️ Tools are built, but steps 2–4 of section 9 depend on people (see §4) |
| 4 | **Comply with child safety laws**, including a process to report confirmed CSAM to NCMEC or the relevant regional authority (self-certified). | The page commits to staff reporting confirmed CSAM to Nepal Police and/or NCMEC. | ❌ **Process not set up.** Somebody has to own it (see §4, items 1–3) |
| 5 | **Child safety point of contact**: a named person who can explain Kolab's CSAM prevention and enforcement practices and act on them. Entered in Play Console. | info@kolab.com.np is on the page. Play Console needs a **named individual**. | ⚠️ Name a person (see §4, item 1) |

All apps must also follow the general Child Endangerment policy: no content that sexualises
children or puts them at risk. Section 4 of the page covers this.

---

## 2. Developer implementation checklist

✅ built · ⚠️ partly built or manual · ❌ not built

### User-facing app (mobile and web)
| Item | Status | Notes |
|---|---|---|
| Report a user or profile | ✅ | ⋯ menu, `POST /api/reports` |
| Report a message | ✅ | Long-press a message, or the chat header |
| Report events and campaigns | ✅ | ⋯ menu on the listing |
| Report an uploaded deliverable | ✅ | "Raise an issue" (`targetType DELIVERABLE`). Only the campaign's business can use it |
| Block users | ✅ | Works both ways, server-side |
| Show Community Guidelines | ✅ | Shown on the agreement screen and under Help & Safety → Community Guidelines. ⚠️ The seeded safety sections are **unpublished drafts** until someone publishes them in Admin → Legal |
| Show the Child Safety Standards | ⚠️ | **Web done:** linked from the footer and from the Help & Safety page (`/creator/safety`, `/business/safety`). **Mobile is on hold for now** (owner decision, 2026-12-05): add it to `help-safety.tsx` later |
| Child safety reporting contact | ⚠️ | **Web done:** a "Report a child safety concern" mail link on the Help & Safety page. **Mobile is on hold** |
| Dedicated report reason: "Child sexual abuse or exploitation" | ❌ | Today users have to pick "Exploitation or unsafe content". Add a `CHILD_SAFETY` reason with priority URGENT |
| Age gate at 16 | ⚠️ | The gate exists (`legal.minimumAge`), but it **defaults to 18**. Set it to **16** in admin platform settings so the app matches the page and the Play target audience |
| Guardian permission for users aged 16–17 | ❌ | There is no step for a parent or guardian to give permission. At minimum, add a checkbox at sign-up for users aged 16–17 confirming they have permission |

### Admin dashboard (`/admin/moderation`)
| Item | Status | Notes |
|---|---|---|
| One place to manage all reports | ✅ | Queue, filters, search |
| Report categories and priority | ✅ | `priorityForReason`: EXPLOITATION, AGE_INAPPROPRIATE, VIOLENCE and ILLEGAL_CONTENT are URGENT |
| Review reported accounts and content | ✅ | An evidence snapshot is saved with each report |
| Remove or restrict content | ✅ | Remove, hide pending review, restore |
| Suspend or terminate accounts | ✅ | Temporary or permanent suspension, plus a messaging restriction |
| Internal investigation notes | ✅ | Internal notes on the report; notes on actions |
| Incident status tracking | ✅ | NEW → UNDER_REVIEW → NEEDS_MORE_INFO → ACTION_TAKEN / DISMISSED → RESOLVED, with assignment |
| Secure evidence handling | ⚠️ | The snapshot is stored as JSON. Media in it **is not masked** and every admin can see it. Add click-to-reveal blurring for child-safety reports |
| Audit log of admin actions | ✅ | `audit_logs` and `moderation_actions` |
| Child-safety case type for CSAM (export for police or NCMEC, record of "reported to authority") | ❌ | Add "reported to: authority, date, reference" fields to the report |

### Backend
| Item | Status | Notes |
|---|---|---|
| Secure report submission API | ✅ | Authenticated, rate-limited, duplicate and self-report guarded |
| Report notifications | ✅ | Admin bell and push, plus email for URGENT reports to `MODERATION_ALERT_EMAILS`. **Set this env variable in production** |
| Role-based access control | ⚠️ | Moderation routes use `authorize('ADMIN')`. There is **no separate moderator or child-safety role**, so every admin sees every child-safety report |
| Secure incident records | ✅ | Stored in Postgres with an evidence snapshot. **Evidence hold (2026-12-05):** an account can't be deleted, by its owner or by an admin, while it has an open report against it or any report verified VALID at URGENT priority (`moderation/evidenceHold.ts`). Self-deletion returns 409 `ACCOUNT_UNDER_REVIEW`, and admins get an `account_deletion_blocked` alert. Admin deletion returns 409 `EVIDENCE_HOLD`; suspend the account instead. Reports now survive the *reporter* deleting their account (`reporterId` is set to null instead of cascading). Integration test in `test/moderation.int.test.ts` |
| Data retention | ❌ | No retention policy or deletion job exists for reports or evidence. Decide on a period (see §4) and build it |
| Escalation workflow for urgent incidents | ⚠️ | URGENT priority and email alert are built. There is no escalation if an urgent report sits unreviewed (for example, after X hours). Alerts only reach whoever is on `MODERATION_ALERT_EMAILS` |
| Emailed reports in the queue | ❌ | Emails reach a shared inbox. Moderators must log them by hand, or a feature must be built to import them |

---

## 3. Google Play console checklist

- [ ] Deploy the web app so that https://kolab.com.np/child-safety is live, and check it loads in a private window.
- [ ] Play Console → App content → Child Safety Standards: published standards URL = `https://kolab.com.np/child-safety`.
- [ ] Same form: certify the in-app feedback mechanism (built).
- [ ] Same form: certify CSAM handling and compliance with child safety laws. **Do this only after §4, items 1–3 are in place.**
- [ ] Same form: child safety point of contact = a named person, with an email and phone number they monitor.
- [ ] Target audience 16+: set `legal.minimumAge = 16` so the app's age gate matches.
- [ ] Content rating questionnaire: answer yes to user interaction and user-generated content.
- [ ] Make sure the Terms of Service and Community Guidelines also say 16+ and require guardian permission for 16–17.
- [ ] Apple, for the iOS release: guideline 1.2 is covered (filter, report, block, contact). Set the App Store age rating to match 16+ (probably 16+ or 18+ because of user-generated content and unrestricted chat).

---

## 4. Outstanding before claiming compliance

1. **Name the child safety point of contact.** Name a person and a backup. They must be able to explain the CSAM process, and must be able to act on a report.
2. **Set up the reporting route to authorities.** Who reports confirmed CSAM, to which Nepal Police unit (for example, the Cyber Bureau), and how? Register with or understand NCMEC CyberTipline reporting. Write a one-page internal guide.
3. **Evidence preservation.** The deletion hold is built (see §2, Backend). Still to decide: how long evidence is kept. The hold on URGENT+VALID reports has no expiry until that decision is made.
4. **Make the age gate match the policy.** Set `legal.minimumAge = 16`. Decide how permission from parents or guardians of 16- and 17-year-olds is collected. A checkbox is the minimum; nothing collects it today.
5. **Update the Terms of Service and Community Guidelines** to 16+ with guardian permission, publish the draft safety guidelines, and link them to `/child-safety`. Raise the version number so every user accepts them again.
6. **Link the page in the mobile app.** This is done on the web. Mobile Help & Safety is on hold by the owner's decision. Google requires the in-app *reporting* option, which already exists, not an in-app link to this page.
7. **Moderator briefing.** The page says moderators are briefed. Brief them and keep a record that you did.
8. **Restrict access to child-safety reports** to named staff (role-based access), and mask media in the evidence by default.
9. **Hours of cover.** The page says there is no 24/7 monitoring. Set a target time to review urgent reports.
10. **Legal review** of the page, especially sections 3, 9 and 11, and the law citations.
11. **Annual review.** Give someone ownership, and set a calendar reminder for December 2027.
12. **Nepali translation.** Translate the page only after the English version has been approved.
