# Child Safety: internal compliance notes

This file is for Kolab internal use only. The public policy is at `/child-safety`
(`web/src/pages/landing/content/ChildSafetyPage.tsx`). The platform safety features it
relies on are described in [UGC_SAFETY.md](UGC_SAFETY.md).

> **Disclaimer.** The public Child Safety Standards and this checklist are not legal advice.
> Have them reviewed by qualified legal counsel in Nepal before Kolab states that it complies
> with any law or app-store policy. The page's statements about Nepalese law were drafted from
> general knowledge of the statutes. Counsel should check the citations and section references.

## 1. Requirement types

**Required by law (Nepal).** The Act Relating to Children, 2075 (2018) defines a child as anyone
under 18 and makes sexual abuse of children, including child pornography, an offence. The Muluki
Criminal Code, 2074 (2017), the Human Trafficking and Transportation (Control) Act, 2064 (2007) and
the Electronic Transactions Act, 2063 (2008) all cover related crimes. The Individual Privacy Act,
2075 (2018) governs personal data. **Counsel must confirm whether Nepal requires platforms to report
CSAM, and to whom.** The page does not claim that such a duty exists.

**Required by app stores.** Google Play's Child Safety Standards policy covers apps in the Social
and Dating categories. Apple Review Guideline 1.2 and 1.2.1(a) cover user-generated content.

**Recommended practice.** WeProtect Model National Response, hash-matching, NCMEC/IWF reporting,
and transparency reporting.

## 2. What the app and backend need

| # | Requirement | Status |
|---|---|---|
| 1 | In-app reporting of profiles, events, competitions, entries, portfolio items, messages and deliverables | **Built** (`POST /api/reports`) |
| 2 | Child-safety report reasons (`EXPLOITATION`, `AGE_INAPPROPRIATE`) treated as urgent | **Built** (`priorityForReason`) |
| 3 | Urgent reports alert admins by bell, push and email | **Built.** Needs `MODERATION_ALERT_EMAILS` set in production |
| 4 | Block users | **Built** |
| 5 | 18+ age gate when accepting the terms | **Built** (declared DOB, `legal.minimumAge` = 18) |
| 6 | Admin actions: remove or hide content, restrict, suspend temporarily or permanently | **Built** (`/admin/moderation`) |
| 7 | Report reason labelled "Child sexual abuse or exploitation" in the app, so users don't have to choose "Exploitation or unsafe content" | **Not built.** Recommended |
| 8 | Automatic restriction of an account that is reported as underage or for child exploitation, before a moderator reviews it (the page says it is restricted "straight away" while under review) | **Done by hand.** A moderator must apply it. Automate it, or have moderators do it within a set time |
| 9 | Evidence hold: stop deletion and account purge of reported content and accounts while a case is open | **Check this.** Reports store an evidence snapshot. Confirm that account deletion does not erase it |
| 10 | Restricted access to child-safety reports for a subset of admins | **Not built.** All moderators currently see every report |
| 11 | Masking of suspected CSAM in the admin UI (blurred until the moderator clicks to reveal) | **Not built** |
| 12 | Link to `/child-safety` from the app's Help & Safety screen and from Settings | **Not built** (the web footer links to it) |
| 13 | Log emailed child-safety reports into the moderation queue | **Not built.** Today they reach a shared inbox |
| 14 | Video screening | **Not built.** The page states this openly |
| 15 | CSAM hash-matching (for example PhotoDNA or Google CSAI Match) | **Not built.** The page states this openly |
| 16 | Ban returning users (identity, phone or device signals) | **Partly possible.** The page only says "may" |

## 3. App-store checklist

**Google Play: Child Safety Standards (Social/Dating apps)**
- [x] Published standards page that is publicly reachable, is not a PDF, names Kolab, and refers to CSAE explicitly → `https://kolab.com.np/child-safety`
- [x] In-app way for users to raise concerns without leaving the app
- [x] Describes how CSAM is handled and that Kolab acts on it
- [ ] States compliance with child safety laws, including reporting to authorities. Counsel to confirm Nepal's reporting duty
- [x] Named child safety contact → info@kolab.com.np. It must be monitored, and the person who monitors it must be able to explain Kolab's CSAM process
- [ ] Fill in the Child Safety Standards declaration in the Play Console (App content) with the URL and contact

**Apple: 1.2 / 1.2.1(a)**
- [x] Filtering of objectionable content (text and images screened)
- [x] Reporting, with timely responses
- [x] Blocking abusive users
- [x] Published contact information
- [x] Age restriction for creator content (18+ gate)
- [ ] Age rating questionnaire in App Store Connect matches 18+ / user-generated content
- [ ] App Review notes mention `/child-safety`

## 4. Decisions to confirm before claiming compliance

1. **The Terms and the age gate disagree.** The Terms say "18+ or parental/guardian consent" but the gate enforces 18+. The page says 18+. Correct the Terms.
2. **Child safety contact.** Should info@kolab.com.np stay the contact, or should Kolab create a dedicated mailbox such as safety@? Who monitors it, and how quickly do they respond?
3. **Designated child safety lead.** Section 8 refers to one. Name a person and a backup.
4. **Reporting route to the authorities.** Which Nepal Police unit (for example the Cyber Bureau) does Kolab report to, and how? Does Kolab also report to the NCMEC CyberTipline? The page says "may".
5. **Evidence retention period** for closed child-safety cases.
6. **Staff training.** The page commits to briefing moderators. Hold that briefing and keep a record of it.
7. **Minors in campaign content (§4.4).** Is the guardian-permission rule acceptable to the business? Should it also go into the Community Guidelines, so users accept it in the app?
8. **Community Guidelines.** The draft safety sections from `db:seed:safety-guidelines` must be published, and they should link to `/child-safety`.
9. **Annual review.** Set an owner and a calendar reminder.
10. **Nepali translation.** Translate the page only after the English version has been approved by counsel.
