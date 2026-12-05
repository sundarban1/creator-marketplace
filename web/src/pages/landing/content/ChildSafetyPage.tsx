import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, Mail } from 'lucide-react';
import { ContentPageLayout } from './ContentPageLayout';
import { ContentSection, ContentList } from '../components/ContentBlocks';
import { organizationSchema, webPageSchema } from '../../../lib/seo/schema';
import { LandingLanguageProvider, useLandingLanguage } from '../context/LanguageContext';

// Kolab Child Safety Standards — the published standards Google Play's Child
// Safety Standards policy requires of Social apps (support.google.com/
// googleplay/android-developer/answer/14747720): explicitly prohibit CSAE,
// globally accessible web page, names the app/developer as on the store
// listing, in-app feedback mechanism, CSAM action, child safety law
// compliance (incl. reporting confirmed CSAM to NCMEC or the regional
// authority), and a designated child safety point of contact.
//
// HONESTY RULE: every statement about what Kolab *does* must match what is
// actually built (docs/UGC_SAFETY.md, docs/CHILD_SAFETY_COMPLIANCE.md).
// Kolab does NOT run automated CSAM detection, does NOT verify age with ID,
// does NOT report to authorities automatically, does NOT monitor 24/7, and
// has NO formal partnership with any child protection organisation. Don't
// add wording implying otherwise without shipping the capability first.
//
// English-only on purpose: a policy must not drift between translations.

const PATH = '/child-safety';
const APP_NAME = 'Kolab – Creator Marketplace';
const COMPANY = 'Kolab Technologies Pvt. Ltd.';
const EMAIL = 'info@kolab.com.np';
const MIN_AGE = 16;
const EFFECTIVE_DATE = '5 December 2026';
const LAST_UPDATED = '5 December 2026';

const SEO_TITLE = 'Child Safety Standards | Kolab';
const SEO_DESCRIPTION =
  'Kolab’s published standards against child sexual abuse and exploitation (CSAE): zero tolerance, 16+ eligibility, in-app reporting, moderation, CSAM handling and our child safety point of contact.';

function Sub({ children }: { children: ReactNode }) {
  return <h3 className="pt-2 text-[16px] font-bold text-ink dark:text-white">{children}</h3>;
}

function Mailto() {
  return (
    <a href={`mailto:${EMAIL}?subject=Child%20safety%20report`} className="font-semibold text-violet underline-offset-2 hover:underline">
      {EMAIL}
    </a>
  );
}

function Ext({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className="text-violet underline-offset-2 hover:underline">
      {children}
    </a>
  );
}

function InLink({ to, children }: { to: string; children: ReactNode }) {
  return <Link to={to} className="text-violet underline-offset-2 hover:underline">{children}</Link>;
}

function Steps({ items }: { items: ReactNode[] }) {
  return (
    <ol className="list-decimal space-y-2.5 pl-5 text-[15px] leading-relaxed text-ink-soft marker:font-semibold marker:text-violet dark:text-white">
      {items.map((it, i) => <li key={i}>{it}</li>)}
    </ol>
  );
}

export function ChildSafetyPage() {
  return (
    <LandingLanguageProvider>
      <ChildSafetyPageInner />
    </LandingLanguageProvider>
  );
}

function ChildSafetyPageInner() {
  const { d } = useLandingLanguage();

  return (
    <ContentPageLayout
      seo={{
        title: SEO_TITLE,
        description: SEO_DESCRIPTION,
        path: PATH,
        keywords: ['Kolab child safety', 'child safety standards', 'CSAE policy', 'report child abuse Nepal'],
        jsonLd: [organizationSchema(), webPageSchema({ path: PATH, title: SEO_TITLE, description: SEO_DESCRIPTION })],
      }}
      breadcrumb={[{ name: d.contentPage.home, path: '/' }, { name: 'Child Safety Standards', path: PATH }]}
      heading="Child Safety Standards"
      intro={`${COMPANY} has zero tolerance for child sexual abuse and exploitation (CSAE) on ${APP_NAME}. These standards explain what is prohibited, who must follow them, how to report a concern, and how we respond.`}
      related={[
        { label: 'Community Guidelines', path: '/community-guidelines', description: 'The rules every Kolab user agrees to.' },
        { label: 'Terms of Service', path: '/terms', description: 'The full terms that govern using Kolab.' },
        { label: 'Privacy Policy', path: '/privacy', description: 'How personal information is collected and used.' },
        { label: 'Trust & Safety', path: '/trust-and-safety', description: 'How collaboration on Kolab is kept safe.' },
      ]}
      hideBreadcrumb
    >
      <p className="-mt-8 text-sm text-ink-soft dark:text-white/70">
        Effective date: {EFFECTIVE_DATE} · Last updated: {LAST_UPDATED}
      </p>

      {/* Urgent-help callout first: someone landing here may need it now. */}
      <div className="rounded-2xl border border-brand-orange/30 bg-brand-orange/[0.06] p-5 sm:p-6">
        <p className="flex items-center gap-2 text-[15px] font-bold text-ink dark:text-white">
          <AlertTriangle size={18} className="text-brand-orange" />
          If a child is in immediate danger
        </p>
        <div className="mt-2 space-y-2 text-[15px] leading-relaxed text-ink-soft dark:text-white">
          <p>
            Contact Nepal Police on <strong>100</strong> or Child Helpline Nepal on <strong>1098</strong> straight away. Kolab is not an
            emergency service and does not monitor reports around the clock.
          </p>
          <p>
            Then tell us: report the profile, message or content in the Kolab app, or email <Mailto /> with the subject “Child
            safety report”. Do not download, screenshot, forward or re-share sexual images of a child, even to report them.
          </p>
        </div>
      </div>

      <ContentSection heading="At a glance">
        <ContentList
          items={[
            `Kolab is for users aged ${MIN_AGE} and over. Users aged ${MIN_AGE} or 17 need a parent’s or legal guardian’s permission and supervision.`,
            'Child sexual abuse material, grooming, sextortion and any other sexual exploitation of a child are banned, and lead to permanent removal from Kolab.',
            'Profiles, messages, events, campaigns, competitions, portfolio items and submitted deliverables can all be reported inside the app. Child-exploitation reports are treated as urgent.',
            'We remove harmful content, suspend or terminate accounts, keep evidence securely, and report confirmed child sexual abuse material to the authorities.',
            `Child safety point of contact: ${EMAIL}`,
          ]}
        />
      </ContentSection>

      <ContentSection heading="1. Introduction and commitment to child safety">
        <p>
          {APP_NAME} (“Kolab”) is operated by {COMPANY}, a company registered in Nepal. Kolab is a social platform where content
          creators and businesses find opportunities, take part in events and campaigns, message each other, and exchange creative
          work such as images, videos and deliverables.
        </p>
        <p>
          Any platform where people meet and share content can be misused to harm children. We are committed to keeping Kolab safe,
          and we do not accept our platform being used to sexualise, exploit, groom, harass or endanger a child in any way. These are
          Kolab’s published standards against child sexual abuse and exploitation. They apply to the Kolab apps on Android and iOS
          and to kolab.com.np.
        </p>
        <p>
          In these standards a <strong>child</strong> or <strong>minor</strong> is anyone under 18, which matches the definition in
          Nepal’s Act Relating to Children, 2075 (2018). <strong>CSAE</strong> means child sexual abuse and exploitation.{' '}
          <strong>CSAM</strong> means child sexual abuse material.
        </p>
      </ContentSection>

      <ContentSection heading="2. Scope and applicability">
        <p>These standards apply to everyone who uses or works on Kolab:</p>
        <ContentList
          items={[
            'Creators, including individuals, teams and agencies.',
            'Business accounts, brands and organisations.',
            'Event, campaign and competition organisers.',
            'Anyone else using Kolab, including visitors browsing public pages.',
            'Kolab staff, administrators and moderators.',
            'Third parties that work with Kolab or run activities through the platform.',
          ]}
        />
        <p>
          They cover everything on Kolab: profiles, bios, photos, portfolio items, events, campaigns, competitions and entries,
          applications, proposals, chat messages, attachments and deliverables. They also apply to conduct off the platform that
          starts on Kolab, such as moving a conversation that began in Kolab chat to another app. These standards sit alongside
          our <InLink to="/terms">Terms of Service</InLink>, <InLink to="/community-guidelines">Community Guidelines</InLink> and{' '}
          <InLink to="/privacy">Privacy Policy</InLink>.
        </p>
      </ContentSection>

      <ContentSection heading="3. Age restrictions and account eligibility">
        <Sub>3.1 Minimum age</Sub>
        <p>
          You must be at least <strong>{MIN_AGE} years old</strong> to use Kolab. Before signing up or logging in, every user must
          accept the Terms of Service and Community Guidelines and give their date of birth. Business accounts must be managed by an
          adult with authority to act for the business.
        </p>
        <Sub>3.2 Users aged {MIN_AGE} and 17</Sub>
        <p>
          A user aged {MIN_AGE} or 17 may use Kolab only with the permission of a parent or legal guardian. The parent or guardian
          must:
        </p>
        <ContentList
          items={[
            'Supervise the account, including the user’s profile, uploads, applications and messages.',
            'Agree to any collaboration, campaign, event or competition before the user takes part, including its payment terms.',
            'Be present, or arrange for a trusted adult to be present, at any in-person shoot, event or meeting.',
          ]}
        />
        <Sub>3.3 Rules for adults dealing with users under 18</Sub>
        <ContentList
          items={[
            'Keep all communication on Kolab chat. Do not ask for the user’s personal phone number, social media or private contact details.',
            'Never ask for personal, private or intimate photos or videos, or anything outside an agreed and appropriate brief.',
            'Never ask the user to keep anything secret from their parent or guardian.',
            'Agree payments and in-person arrangements with the parent or guardian, not with the minor alone.',
          ]}
        />
        <Sub>3.4 How we identify ineligible accounts</Sub>
        <p>
          The date of birth is declared by the user. <strong>Kolab does not currently verify age with ID.</strong> We review an
          account when it is reported as belonging to someone under {MIN_AGE} or as being used by a minor without supervision, when
          its content or messages suggest this, or when identity verification or a moderation review shows it. We may then:
        </p>
        <ContentList
          items={[
            'Restrict the account while we review it, so it cannot message, apply, publish or upload.',
            'Ask for proof of age, or ask a parent or guardian to confirm their permission.',
            `Close the account if the user is under ${MIN_AGE}, or if a minor’s parent or guardian does not confirm their permission.`,
            'Investigate any adult who broke the rules in section 3.3.',
          ]}
        />
        <Sub>3.5 Children in content</Sub>
        <p>
          Any content that features a child, for example a family product shoot, must be non-sexual and fit for the child’s age. The
          child’s parent or legal guardian must agree to it, and the child must be supervised throughout. No business may ask for,
          pay for or approve content that sexualises, endangers or exploits a child.
        </p>
      </ContentSection>

      <ContentSection heading="4. Prohibition of child sexual abuse and exploitation">
        <p>
          <strong>Kolab explicitly prohibits child sexual abuse and exploitation (CSAE).</strong> We have zero tolerance for the
          following, and breaking any one of these rules is enough for permanent removal:
        </p>
        <ContentList
          items={[
            'Child sexual abuse material (CSAM), including real, drawn, computer-generated and AI-generated material.',
            'Grooming: building trust with a child, or with a child’s carer, in order to sexually abuse or exploit the child.',
            'Sexual harassment of a minor, or sexual or otherwise inappropriate messages to or about a minor.',
            'Sextortion: threatening to share a child’s intimate images, or using them to demand money, more images or a meeting.',
            'Trafficking of children, or recruiting children for sexual or exploitative work.',
            'Encouraging, helping, praising or promoting child abuse.',
            'Sharing or asking for sexually explicit images, videos or messages involving a minor.',
            'Trying to arrange an inappropriate meeting with a child, whether online or in person.',
          ]}
        />
      </ContentSection>

      <ContentSection heading="5. Prohibited content and user behaviour">
        <p>In addition to section 4, the following is not allowed on Kolab:</p>
        <ContentList
          items={[
            'Sexualised images or videos of minors, including suggestive poses, clothing or captions, or content that draws sexual attention to a child’s body.',
            'Campaigns, events, competitions or briefs that sexualise minors, aim sexual content at minors, or treat children as a sexual subject.',
            'Asking anyone for photos or videos of a child that are private, intimate, inappropriate, or unrelated to an agreed and appropriate brief.',
            'Grooming or manipulation, such as flattery, gifts, payments or promises of work used to win a minor’s trust, or asking for secrecy.',
            'Harassment, bullying, threats or humiliation aimed at a minor.',
            'Recruitment or “collaboration” offers that are a cover for exploiting children, including modelling or casting calls that ask for private contact with a child.',
            'Using Kolab in any other way to find, contact, groom or exploit a child, or to advertise or share material that does.',
          ]}
        />
      </ContentSection>

      <ContentSection heading="6. Child safety reporting mechanisms">
        <Sub>6.1 In the app</Sub>
        <p>Signed-in users can report content without leaving the app:</p>
        <ContentList
          items={[
            'Creator and business profiles: use the ⋯ menu on the profile.',
            'Events, campaigns and competitions: use the ⋯ menu on the listing.',
            'Competition entries and portfolio items: use the report option on the item.',
            'Chat messages: long-press the message and choose Report, or use Report in the chat header.',
            'Submitted deliverables: businesses can use “Raise an issue” on the work.',
          ]}
        />
        <p>
          For a child safety concern, choose <strong>“Exploitation or unsafe content”</strong> or{' '}
          <strong>“Content inappropriate for the app’s age rating”</strong>. You can also block the account, so it can no longer
          contact you or appear in your feeds.
        </p>
        <Sub>6.2 By email</Sub>
        <p>
          You do not need a Kolab account to report. Email <Mailto /> with the subject “Child safety report”. Where you can, include
          the profile name or link, what happened and when. <strong>Do not attach sexual images of a child.</strong> Describe them and
          tell us where they are on Kolab instead.
        </p>
        <Sub>6.3 Protection for people who report</Sub>
        <p>
          Reports are confidential. The person you report is not told who reported them. We do not tolerate retaliation against
          anyone who reports in good faith, and retaliation is itself a violation. Knowingly false reports made to harass someone
          may lead to action against the person who made them.
        </p>
      </ContentSection>

      <ContentSection heading="7. In-app reporting and moderation procedures">
        <ContentList
          items={[
            'Every in-app report is saved, together with a copy of the reported content, and goes to Kolab’s moderation dashboard. Our moderators are alerted.',
            'Reports for exploitation, age-inappropriate content, violence or illegal content are marked urgent and reviewed before other reports.',
            'Emailed reports are reviewed by the same moderation team and recorded alongside in-app reports.',
            'A moderator reviews the report, the reported account and the content, records whether the report is valid, and takes action under section 8. Every step is logged.',
            'Content can be hidden or removed straight away, before the review ends, where needed to protect a child.',
          ]}
        />
        <p>
          Before publication, Kolab automatically screens some text and images, such as profile photos, bios, events and portfolio
          uploads, for unsafe content. This is a general safety filter. <strong>It is not a CSAM detection system</strong>, it does
          not catch everything, and videos are not screened automatically. Reports are reviewed by people during our operating hours.{' '}
          <strong>Kolab does not currently provide 24/7 monitoring</strong>, which is why urgent danger should always be reported to
          the police first.
        </p>
      </ContentSection>

      <ContentSection heading="8. Account suspension and termination">
        <p>Depending on how serious the violation is, Kolab may:</p>
        <ContentList
          items={[
            'Remove or hide the content.',
            'Issue an official warning.',
            'Restrict the account from messaging for a set period.',
            'Suspend the account temporarily, including while a case is investigated.',
            'Terminate the account permanently. This is the outcome for any violation of section 4, and we may refuse future accounts from the same person.',
            'Block further contact between the people involved.',
          ]}
        />
        <p>
          Account holders are told the reason for the action and how to appeal, unless telling them could put a child at risk or
          harm a police investigation.
        </p>
      </ContentSection>

      <ContentSection heading="9. Handling and escalation of suspected CSAM">
        <p>
          Uploading, sharing, storing, requesting, selling, linking to or distributing CSAM on Kolab is strictly prohibited. It is
          also a serious crime under Nepalese law and in many other countries. When Kolab becomes aware of suspected CSAM:
        </p>
        <Steps
          items={[
            'The content is removed from view and the uploading account is suspended straight away.',
            'Only authorised staff may view the material, and only as much as needed to confirm it and decide on action.',
            'Staff must not download, copy, screenshot, forward or otherwise reproduce the material, except as the authorities direct or the law requires to preserve evidence.',
            'Records of the content and the account are kept securely under restricted access, and are not deleted while they may be needed for an investigation.',
            <>
              Confirmed CSAM is reported by Kolab staff to Nepal Police and, where appropriate, to the{' '}
              <Ext href="https://report.cybertip.org/">National Center for Missing &amp; Exploited Children (NCMEC) CyberTipline</Ext>.
              Reports are made by people. They are not sent automatically.
            </>,
            'The account is permanently terminated.',
          ]}
        />
        <p>
          If you come across CSAM on Kolab, do not save or share it, even to report it. Report it using section 6 and tell us
          where you saw it.
        </p>
      </ContentSection>

      <ContentSection heading="10. Child safety incident response">
        <p>Kolab staff and moderators follow these steps for every child safety incident:</p>
        <Steps
          items={[
            <><strong>Receive.</strong> A report comes in through the app or by email, or a moderator or the screening filter flags something.</>,
            <><strong>Assess.</strong> Judge how serious it is and whether a child is at risk now. Suspected CSAM, or a planned meeting with a child, is the highest priority.</>,
            <><strong>Restrict.</strong> Hide the content and restrict or suspend the accounts involved where needed to stop further harm.</>,
            <><strong>Escalate.</strong> Send urgent incidents to Kolab’s child safety point of contact right away, without waiting for the normal queue.</>,
            <><strong>Preserve.</strong> Keep the relevant records, such as report details, account data and message history, under restricted access.</>,
            <><strong>Notify authorities.</strong> Contact Nepal Police or the appropriate child protection authority when the law requires it, or when a child may be at risk.</>,
            <><strong>Document and close.</strong> Record what happened, what we did, who was told and the final outcome, and review whether any safeguard needs to change.</>,
          ]}
        />
      </ContentSection>

      <ContentSection heading="11. Cooperation with law enforcement and child protection authorities">
        <p>Kolab cooperates with:</p>
        <ContentList
          items={[
            'Nepal Police, including its cybercrime and child protection units.',
            'Child protection bodies and services in Nepal, such as the National Child Rights Council and Child Helpline Nepal (1098).',
            'Courts and competent regulators in Nepal, under valid legal process.',
            'Recognised international child protection organisations, such as NCMEC, where appropriate and lawful.',
          ]}
        />
        <p>
          We respond to lawful requests for information about child safety cases, sharing only what the request covers or the law
          allows. <strong>Kolab does not currently have formal partnerships or reporting agreements with any of these
          organisations.</strong> We contact them through their public reporting channels.
        </p>
      </ContentSection>

      <ContentSection heading="12. Privacy and confidentiality">
        <ContentList
          items={[
            'Only staff who need child safety reports and evidence for their role can access them.',
            'Complaints are handled confidentially. A reporter’s identity is not shared with the reported account.',
            'Information about a child is shared only with those who need it to protect the child, or as the law requires.',
            'Evidence is kept only as long as needed to resolve the case, meet legal duties and support any investigation, then deleted securely.',
          ]}
        />
        <p>
          We handle personal information under Nepal’s Individual Privacy Act, 2075 (2018) and our{' '}
          <InLink to="/privacy">Privacy Policy</InLink>.
        </p>
      </ContentSection>

      <ContentSection heading="13. Child safety awareness and prevention">
        <ContentList
          items={[
            'Every user must accept Kolab’s Terms of Service and Community Guidelines, which prohibit CSAE, before using the app, and again when they change.',
            'These standards are public, and are linked from the footer of kolab.com.np.',
            'Anyone who moderates content on Kolab is briefed on these standards, the incident response steps and safe handling of suspected CSAM.',
            'Creators and businesses working with users under 18, or with content that features a child, must follow sections 3.3 and 3.5.',
            'Users can block any account. Blocking works both ways and takes effect straight away.',
          ]}
        />
      </ContentSection>

      <ContentSection heading="14. Dedicated child safety contact">
        <div className="rounded-2xl border border-ink/10 bg-white p-5 dark:border-white/10 dark:bg-ink-elevated">
          <dl className="grid gap-x-6 gap-y-2 text-[15px] sm:grid-cols-[auto_1fr]">
            <dt className="font-semibold text-ink dark:text-white">Company</dt>
            <dd>{COMPANY}</dd>
            <dt className="font-semibold text-ink dark:text-white">App</dt>
            <dd>{APP_NAME} (Android and iOS)</dd>
            <dt className="font-semibold text-ink dark:text-white">Website</dt>
            <dd><Ext href="https://kolab.com.np">https://kolab.com.np</Ext></dd>
            <dt className="font-semibold text-ink dark:text-white">Email</dt>
            <dd className="flex items-center gap-1.5"><Mail size={15} className="text-violet" /><Mailto /></dd>
            <dt className="font-semibold text-ink dark:text-white">Location</dt>
            <dd>Nepal</dd>
          </dl>
        </div>
        <p>
          This is Kolab’s designated child safety point of contact. Use it to report suspected child sexual abuse or exploitation
          on Kolab, or to raise any other child safety concern. App stores and authorities can also use it to reach the person
          responsible for our child safety review and enforcement procedures. Put “Child safety report” in the subject line so
          your message is prioritised. In an emergency, contact Nepal Police (100) or Child Helpline Nepal (1098) first.
        </p>
      </ContentSection>

      <ContentSection heading="15. Policy enforcement and periodic updates">
        <p>
          These standards are enforced as set out in sections 7 to 10. We review them at least once a year, and after any serious
          incident. We also update them when laws, app store policies, safety practices or how Kolab works change. The “Last
          updated” date at the top of this page shows when they last changed. Where a change affects users’ obligations, we will
          also update the Community Guidelines that users accept in the app.
        </p>
        <p className="text-sm">
          Effective date: {EFFECTIVE_DATE} · Last updated: {LAST_UPDATED}
        </p>
      </ContentSection>

      <ContentSection heading="Legal framework and references">
        <p>
          These standards are written with the following laws and policies in mind. They are not legal advice, and they do not
          replace any legal duty that applies to you.
        </p>
        <ContentList
          items={[
            'Act Relating to Children, 2075 (2018), Nepal: defines a child as under 18 and makes sexual abuse of children, including child pornography, an offence.',
            'Muluki Criminal Code, 2074 (2017), Nepal: sexual offences and offences against children.',
            'Human Trafficking and Transportation (Control) Act, 2064 (2007), Nepal.',
            'Electronic Transactions Act, 2063 (2008), Nepal: publication of illegal material in electronic form.',
            'Individual Privacy Act, 2075 (2018), Nepal.',
            'UN Convention on the Rights of the Child, and its Optional Protocol on the sale of children, child prostitution and child pornography.',
          ]}
        />
        <p>
          See also <Ext href="https://support.google.com/googleplay/android-developer/answer/14747720">Google Play’s Child Safety Standards policy</Ext>,{' '}
          <Ext href="https://developer.apple.com/app-store/review/guidelines/#user-generated-content">Apple App Store Review Guidelines 1.2 (User-Generated Content)</Ext>{' '}
          and the <Ext href="https://www.technologycoalition.org/">Tech Coalition</Ext>’s guidance for developers.
        </p>
      </ContentSection>
    </ContentPageLayout>
  );
}
