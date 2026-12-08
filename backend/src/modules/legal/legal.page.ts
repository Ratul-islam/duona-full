/**
 * The Privacy Policy and Terms & Conditions for Arena and Arena Studio, on one page (/legal). Both apps open it
 * from their single "Privacy & Terms" button. Plain HTML and CSS (no scripts), readable in the apps' in-app
 * browser and on any phone, in light or dark mode.
 */

export const LEGAL_EFFECTIVE_DATE = "November 28, 2026";
const CONTACT = "support@duonamicarena.com";

export const LEGAL_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>Privacy &amp; Terms · Duonamic Arena</title>
<meta name="description" content="Privacy Policy and Terms &amp; Conditions for Arena and Arena Studio by Duonamic.">
<meta name="color-scheme" content="light dark">
<style>
  :root {
    --bg: #f5f5f7; --surface: #ffffff; --text: #111113; --muted: #5b5b62; --faint: #8b8b92;
    --border: #e3e3e8; --accent: #74d700; --accent-ink: #2f5a00; --accent-soft: rgba(116, 215, 0, 0.14);
  }
  @media (prefers-color-scheme: dark) {
    :root {
      --bg: #0a0a0a; --surface: #141414; --text: #f5f5f5; --muted: #a1a1a6; --faint: #6b6b70;
      --border: #262628; --accent: #74d700; --accent-ink: #9be83a; --accent-soft: rgba(116, 215, 0, 0.14);
    }
  }
  * { box-sizing: border-box; }
  html { scroll-behavior: smooth; scroll-padding-top: 76px; }
  body {
    margin: 0; background: var(--bg); color: var(--text);
    font: 16px/1.65 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
    -webkit-text-size-adjust: 100%;
  }
  a { color: var(--accent-ink); text-underline-offset: 2px; }
  .bar {
    position: sticky; top: 0; z-index: 2; background: color-mix(in srgb, var(--bg) 88%, transparent);
    backdrop-filter: saturate(160%) blur(12px); -webkit-backdrop-filter: saturate(160%) blur(12px);
    border-bottom: 1px solid var(--border);
  }
  .bar-inner { max-width: 760px; margin: 0 auto; padding: 12px 20px; display: flex; align-items: center; gap: 12px; }
  .brand { font-weight: 800; letter-spacing: 0.2px; margin-right: auto; white-space: nowrap; }
  .brand span { color: var(--accent-ink); }
  .tabs { display: flex; gap: 6px; }
  .tabs a {
    text-decoration: none; color: var(--text); font-weight: 600; font-size: 14px;
    padding: 7px 12px; border-radius: 999px; border: 1px solid var(--border); background: var(--surface); white-space: nowrap;
  }
  main { max-width: 760px; margin: 0 auto; padding: 24px 20px 64px; }
  .hero { padding: 8px 0 8px; }
  .hero h1 { font-size: 30px; line-height: 1.2; margin: 0 0 8px; letter-spacing: -0.3px; }
  .hero p { margin: 0; color: var(--muted); }
  .pill {
    display: inline-block; margin-top: 14px; padding: 4px 10px; border-radius: 999px;
    background: var(--accent-soft); color: var(--accent-ink); font-size: 13px; font-weight: 700;
  }
  .doc {
    background: var(--surface); border: 1px solid var(--border); border-radius: 20px;
    padding: 24px 22px; margin-top: 24px;
  }
  .doc > h2 { font-size: 24px; margin: 0 0 4px; letter-spacing: -0.2px; }
  .doc > .sub { color: var(--muted); margin: 0 0 16px; font-size: 14px; }
  h3 { font-size: 18px; margin: 28px 0 8px; }
  h4 { font-size: 15px; margin: 18px 0 4px; }
  p, li { color: var(--text); }
  ul { padding-left: 20px; margin: 8px 0; }
  li { margin: 4px 0; }
  .muted { color: var(--muted); }
  .toc { background: var(--bg); border: 1px solid var(--border); border-radius: 14px; padding: 12px 16px; margin: 12px 0 8px; }
  .toc ol { margin: 6px 0 0; padding-left: 20px; columns: 2; column-gap: 28px; }
  .toc li { margin: 2px 0; font-size: 14px; break-inside: avoid; }
  .toc a { text-decoration: none; }
  .note {
    border-left: 3px solid var(--accent); background: var(--accent-soft); border-radius: 8px;
    padding: 10px 14px; margin: 14px 0;
  }
  .caps { text-transform: uppercase; font-size: 14px; letter-spacing: 0.2px; }
  footer { max-width: 760px; margin: 0 auto; padding: 0 20px 48px; color: var(--faint); font-size: 13px; }
  @media (max-width: 520px) {
    .brand { display: none; }
    .tabs { width: 100%; }
    .tabs a { flex: 1; text-align: center; }
    .toc ol { columns: 1; }
    .hero h1 { font-size: 26px; }
    .doc { padding: 20px 16px; border-radius: 16px; }
  }
</style>
</head>
<body>
<div class="bar">
  <div class="bar-inner">
    <div class="brand">Duonamic <span>Arena</span></div>
    <nav class="tabs" aria-label="Sections">
      <a href="#privacy">Privacy Policy</a>
      <a href="#terms">Terms &amp; Conditions</a>
    </nav>
  </div>
</div>

<main>
  <header class="hero">
    <h1>Privacy &amp; Terms</h1>
    <p>How Duonamic handles your information, and the rules for using Arena and Arena Studio.</p>
    <span class="pill">Effective ${LEGAL_EFFECTIVE_DATE}</span>
  </header>

  <!-- ============================== PRIVACY POLICY ============================== -->
  <section class="doc" id="privacy">
    <h2>Privacy Policy</h2>
    <p class="sub">Effective ${LEGAL_EFFECTIVE_DATE}</p>

    <div class="note">
      <strong>The short version.</strong> We collect what we need to run your account, your games and the arenas.
      We don't sell your information, we don't show ads, and we don't use tracking or analytics tools.
      You can delete your account in the app at any time.
    </div>

    <nav class="toc" aria-label="Privacy Policy contents">
      <strong>Contents</strong>
      <ol>
        <li><a href="#p-who">Who we are</a></li>
        <li><a href="#p-collect">What we collect</a></li>
        <li><a href="#p-device">What stays on your phone</a></li>
        <li><a href="#p-use">How we use it</a></li>
        <li><a href="#p-visible">What other people can see</a></li>
        <li><a href="#p-share">Who we share it with</a></li>
        <li><a href="#p-keep">How long we keep it</a></li>
        <li><a href="#p-rights">Your rights and choices</a></li>
        <li><a href="#p-delete">Deleting your account</a></li>
        <li><a href="#p-children">Children</a></li>
        <li><a href="#p-security">Security</a></li>
        <li><a href="#p-transfers">Where your data is processed</a></li>
        <li><a href="#p-changes">Changes to this policy</a></li>
        <li><a href="#p-contact">Contact us</a></li>
      </ol>
    </nav>

    <h3 id="p-who">1. Who we are</h3>
    <p>
      Duonamic ("we", "us") makes <strong>Arena</strong>, the app players use to play and create climbing routes,
      <strong>Arena Studio</strong>, the app gyms and arena owners use to set up and manage their arenas, and the
      connected arena hardware they work with. This policy explains what information we collect through the apps,
      the arenas and our website at duonamicarena.com, and how we use it. If you have questions, email us at
      <a href="mailto:${CONTACT}">${CONTACT}</a>.
    </p>

    <h3 id="p-collect">2. What we collect</h3>
    <h4>Your account</h4>
    <ul>
      <li><strong>Email address and name.</strong> Players give a first and last name; owners give a name.</li>
      <li><strong>Password.</strong> Stored only as a secure one-way hash. We can't see your password.</li>
      <li><strong>Sign in with Google.</strong> If you use it, we receive your name, email address, profile photo and
        Google account ID from Google.</li>
      <li><strong>Optional profile details</strong> (players): your gym, city and country, if you choose to add them.</li>
    </ul>
    <h4>Your games and routes</h4>
    <ul>
      <li>Games you play: the route, score, correct and wrong holes, times and dates.</li>
      <li>Routes you create: name, steps, difficulty, and whether they are private or public.</li>
      <li>Ratings and difficulty grades you give, routes you save as favourites, and attempts made on your routes.</li>
    </ul>
    <h4>Arenas (Arena Studio)</h4>
    <ul>
      <li>Details you enter about an arena: its name, gym, city and country, and whether players can find it.</li>
      <li>Its setup: peg boards, hole layouts and sensor settings, and the players you add as coaches.</li>
      <li>Technical data the arena sends: online status, firmware versions, hardware identifiers, sensor readings and
        game events. This is about the equipment, and is only linked to a person through the games they play.</li>
    </ul>
    <h4>Sign-ins and security</h4>
    <ul>
      <li>When you sign in we record your IP address, your device and app name, and when you were last active. This
        keeps your account secure and lets you see and sign out your devices in the app.</li>
      <li>We send one-time codes by email to verify your address and reset your password.</li>
    </ul>
    <h4>What we don't collect</h4>
    <p>
      We don't collect your precise location, contacts, photos or audio. We don't use advertising, analytics or
      tracking tools, and we don't sell or rent your personal information.
    </p>

    <h3 id="p-device">3. What stays on your phone</h3>
    <ul>
      <li><strong>Camera:</strong> used only to scan an arena's QR code. Scanning happens on your phone; no photos or
        video are stored or sent to us.</li>
      <li><strong>Bluetooth and USB</strong> (Arena Studio): used only to set up arenas and update their firmware. The
        Wi-Fi network name and password you enter go straight from your phone to the arena and are not sent to our
        servers.</li>
      <li><strong>Local storage:</strong> your sign-in is kept in your phone's secure storage, and some arenas and
        routes are saved on your phone so you can create routes offline.</li>
    </ul>

    <h3 id="p-use">4. How we use your information</h3>
    <ul>
      <li>To provide the apps: your account, games, routes, ratings, leaderboards and arena management.</li>
      <li>To keep accounts and arenas secure, prevent abuse and cheating, and verify sign-ins.</li>
      <li>To answer your questions and support requests.</li>
      <li>To keep the service reliable and fix problems.</li>
      <li>To meet our legal obligations.</li>
    </ul>
    <p class="muted">
      Where privacy laws such as the GDPR apply, we rely on these legal bases: providing the service you asked for
      (contract), keeping it secure and working well (legitimate interests), your consent for optional details such
      as your gym, city and country, and compliance with the law.
    </p>

    <h3 id="p-visible">5. What other people can see</h3>
    <ul>
      <li><strong>Other players</strong> can see your name, your gym, city and country (if you added them), your
        scores on leaderboards, your public routes and your recent games. They never see your email address.</li>
      <li><strong>Private routes</strong> are visible only to you.</li>
      <li><strong>If you create a route,</strong> you can see every attempt on it, including the players' names,
        scores and times. Likewise, the creator of a route you play can see your attempts on it.</li>
      <li><strong>Arena owners</strong> can see when their arena is in use, and arenas they choose to list can be
        found by players by name, gym and city.</li>
      <li><strong>Public routes</strong> stay public once published, so other players can keep playing and rating
        them.</li>
    </ul>

    <h3 id="p-share">6. Who we share it with</h3>
    <p>We share information only as needed to run the service:</p>
    <ul>
      <li><strong>Service providers</strong> that work for us: cloud hosting (our servers are in the United States),
        email delivery for verification codes, and app build and update services. They may only use the information
        to provide their service to us.</li>
      <li><strong>Google</strong>, if you choose Sign in with Google.</li>
      <li><strong>When required by law,</strong> or to protect the rights, safety and security of our users, the
        public or Duonamic.</li>
      <li><strong>In a business transfer,</strong> such as a merger or acquisition, in which case this policy
        continues to apply to your information.</li>
    </ul>
    <p>We do not sell your personal information or share it for cross-context behavioural advertising.</p>

    <h3 id="p-keep">7. How long we keep it</h3>
    <p>
      We keep your information while your account is open. Sign-in records are kept until those sign-ins expire or
      are ended. When you delete your account, we delete or anonymise your personal information within 30 days,
      unless the law requires us to keep it longer. Totals that don't identify you, such as how many times a route
      has been played, may remain.
    </p>

    <h3 id="p-rights">8. Your rights and choices</h3>
    <p>Depending on where you live, you can ask us to:</p>
    <ul>
      <li>Give you a copy of your personal information.</li>
      <li>Correct it (you can edit your name, gym, city and country in the app at any time).</li>
      <li>Delete it.</li>
      <li>Restrict or object to how we use it, or withdraw your consent.</li>
    </ul>
    <p>
      <strong>California residents</strong> have the right to know, access, correct and delete their personal
      information, and to not be discriminated against for exercising these rights. We don't sell or share personal
      information as those terms are defined under California law.
    </p>
    <p>
      To make a request, email <a href="mailto:${CONTACT}">${CONTACT}</a> from the email address on your account. We
      may need to verify your identity, and we respond within 30 days (or 45 days where California law allows). You
      can also complain to your local data protection authority.
    </p>

    <h3 id="p-delete">9. Deleting your account</h3>
    <p>
      You can delete your account yourself, in the app: in Arena, open your account and choose <strong>Delete
      account</strong>; in Arena Studio, go to Settings, then Account, then <strong>Delete account</strong>. You confirm
      with your password, or with a code we email you if you sign in with Google.
    </p>
    <p>
      Deleting a player account immediately deletes your account, profile, routes, games, ratings and favourites, and
      ends any game you're playing. Other players who saved one of your routes keep their own copy of it. Deleting an
      owner account immediately removes every arena from it (as Remove arena does), which deletes their peg boards
      and layouts and ends your coaches' access. It can't be undone.
    </p>
    <p>
      If you can't sign in, email <a href="mailto:${CONTACT}?subject=Delete%20my%20account">${CONTACT}</a> from the
      email address on your account with the subject "Delete my account", and we'll delete it within 30 days. Arena
      owners can also remove a single arena from their account in Arena Studio at any time.
    </p>

    <h3 id="p-children">10. Children</h3>
    <p>
      You must be at least 13 years old to create an account. Children under 13 may only play on the account of a
      parent, guardian or coach who supervises them. If we learn that we have collected personal information from a
      child under 13 without a parent's or guardian's consent, we will delete it. If you believe this has happened,
      please contact us.
    </p>

    <h3 id="p-security">11. Security</h3>
    <p>
      We protect your information with encrypted connections (HTTPS), hashed passwords, secure storage of sign-ins
      on your phone, and access controls on our servers. No system is completely secure, so we can't guarantee
      absolute security, but we work to protect your information and will notify you as required by law if a breach
      affects you.
    </p>

    <h3 id="p-transfers">12. Where your data is processed</h3>
    <p>
      Our servers are in the United States. If you use the apps from another country, your information is
      transferred to and processed in the United States, where data protection laws may differ from yours. Where
      required, we use appropriate safeguards for these transfers.
    </p>

    <h3 id="p-changes">13. Changes to this policy</h3>
    <p>
      We may update this policy from time to time. We'll change the effective date at the top, and for significant
      changes we'll let you know in the apps before they take effect.
    </p>

    <h3 id="p-contact">14. Contact us</h3>
    <p>Duonamic · <a href="mailto:${CONTACT}">${CONTACT}</a></p>
  </section>

  <!-- ============================== TERMS & CONDITIONS ============================== -->
  <section class="doc" id="terms">
    <h2>Terms &amp; Conditions</h2>
    <p class="sub">Effective ${LEGAL_EFFECTIVE_DATE}</p>

    <div class="note">
      <strong>Please read these terms carefully.</strong> Climbing and training on an arena is physical activity that
      carries a risk of injury. Section 5 explains your responsibilities, and sections 14 and 15 limit our liability.
    </div>

    <nav class="toc" aria-label="Terms contents">
      <strong>Contents</strong>
      <ol>
        <li><a href="#t-agree">Agreeing to these terms</a></li>
        <li><a href="#t-service">The service</a></li>
        <li><a href="#t-eligible">Who can use it</a></li>
        <li><a href="#t-account">Your account</a></li>
        <li><a href="#t-safety">Physical activity and safety</a></li>
        <li><a href="#t-owners">Arena owners</a></li>
        <li><a href="#t-content">Your routes and content</a></li>
        <li><a href="#t-use">Acceptable use</a></li>
        <li><a href="#t-scores">Scores and leaderboards</a></li>
        <li><a href="#t-updates">Apps and firmware updates</a></li>
        <li><a href="#t-ip">Our intellectual property</a></li>
        <li><a href="#t-third">Third-party services</a></li>
        <li><a href="#t-end">Suspension and termination</a></li>
        <li><a href="#t-disclaim">Disclaimers</a></li>
        <li><a href="#t-liability">Limitation of liability</a></li>
        <li><a href="#t-indemnity">Indemnity</a></li>
        <li><a href="#t-law">Governing law and disputes</a></li>
        <li><a href="#t-changes">Changes to these terms</a></li>
        <li><a href="#t-contact">Contact us</a></li>
      </ol>
    </nav>

    <h3 id="t-agree">1. Agreeing to these terms</h3>
    <p>
      These terms are an agreement between you and Duonamic. By creating an account or using Arena, Arena Studio or
      an arena connected to them, you agree to these terms and to our <a href="#privacy">Privacy Policy</a>. If you
      don't agree, please don't use the service.
    </p>

    <h3 id="t-service">2. The service</h3>
    <p>
      Arena lets players connect to arenas, play and create climbing routes, track their progress and appear on
      leaderboards. Arena Studio lets gyms and owners set up, manage and update their arenas. Arena hardware is sold
      separately, and any warranty for it is covered by the terms under which it was purchased.
    </p>

    <h3 id="t-eligible">3. Who can use it</h3>
    <p>
      You must be at least 13 years old to create an account. If you are under 18, you must have the permission of a
      parent or guardian, who agrees to these terms on your behalf. If you use Arena Studio for a gym or other
      organisation, you confirm that you are authorised to accept these terms for it.
    </p>

    <h3 id="t-account">4. Your account</h3>
    <ul>
      <li>Give accurate information and keep it up to date.</li>
      <li>Keep your password secure and don't share your account. You're responsible for what happens on it.</li>
      <li>Tell us straight away at <a href="mailto:${CONTACT}">${CONTACT}</a> if you think someone else has used your
        account.</li>
    </ul>

    <h3 id="t-safety">5. Physical activity and safety</h3>
    <p class="caps"><strong>
      Climbing, hanging and training on an arena are physically demanding and carry an inherent risk of injury,
      including serious injury. You take part voluntarily and at your own risk.
    </strong></p>
    <ul>
      <li>Make sure you are fit and healthy enough to take part, and consult a doctor if you are unsure. The apps do not
        provide medical or training advice.</li>
      <li>Warm up, use the arena within your ability, and follow the gym's rules, safety instructions and staff.</li>
      <li>Children must be supervised by a responsible adult at all times.</li>
      <li>Keep your attention on your surroundings, not your phone, while climbing.</li>
      <li>Stop immediately if you feel pain, and report any damaged or loose equipment to the arena's owner.</li>
    </ul>
    <p>
      Duonamic does not install, inspect, operate or supervise arenas, walls or gyms, and is not responsible for their
      condition, installation or supervision.
    </p>

    <h3 id="t-owners">6. Arena owners</h3>
    <p>If you use Arena Studio, you are responsible for:</p>
    <ul>
      <li>Installing, securing, maintaining and inspecting your arena and the wall it is mounted on, following our
        instructions and all applicable laws, codes and safety standards.</li>
      <li>Supervising its use and setting appropriate rules for your facility.</li>
      <li>The information you publish about your arena, the coaches you add, and who can access its QR code.</li>
      <li>Keeping your arena's firmware up to date when updates are available.</li>
    </ul>

    <h3 id="t-content">7. Your routes and content</h3>
    <p>
      You own the routes, names, ratings and other content you create. You give Duonamic a worldwide, non-exclusive,
      royalty-free licence to host, store, display and share that content as needed to run the service. Public routes
      are visible to all players and stay public once published. Don't post content that is unlawful, offensive,
      infringes anyone's rights, or impersonates someone. We may remove content that breaks these terms.
    </p>

    <h3 id="t-use">8. Acceptable use</h3>
    <p>You agree not to:</p>
    <ul>
      <li>Hack, disrupt, overload or try to gain unauthorised access to the apps, our servers or any arena.</li>
      <li>Interfere with other people's games or with arenas you don't own.</li>
      <li>Cheat, fake scores or manipulate leaderboards or ratings.</li>
      <li>Reverse engineer the apps or firmware, except where the law allows it.</li>
      <li>Scrape or collect other users' information, or use the service for anything unlawful.</li>
    </ul>

    <h3 id="t-scores">9. Scores and leaderboards</h3>
    <p>
      Scores come from the arena's sensors and may occasionally be inaccurate. We may correct, remove or refuse to
      record scores, ratings or routes that appear to be wrong, invalid or the result of cheating.
    </p>

    <h3 id="t-updates">10. Apps and firmware updates</h3>
    <p>
      We may update the apps and arena firmware to add features, fix problems or improve security. Some features may
      need the latest version. Don't switch off an arena while it is installing an update.
    </p>

    <h3 id="t-ip">11. Our intellectual property</h3>
    <p>
      The apps, firmware, designs, logos and the Duonamic, Arena and Arena Studio names belong to Duonamic. We give you a
      personal, limited, non-transferable licence to use the apps under these terms. All other rights are reserved.
    </p>

    <h3 id="t-third">12. Third-party services</h3>
    <p>
      Some features rely on third parties, such as Google for sign-in and Apple or Google for app downloads. Their own
      terms and policies apply to your use of their services.
    </p>

    <h3 id="t-end">13. Suspension and termination</h3>
    <p>
      You can stop using the service at any time and ask us to delete your account. We may suspend or close accounts,
      or restrict access to arenas, if these terms are broken, to protect other users or the service, or if required
      by law. Sections that by their nature should continue (such as 7, 14, 15, 16 and 17) survive termination.
    </p>

    <h3 id="t-disclaim">14. Disclaimers</h3>
    <p class="caps">
      The service is provided "as is" and "as available". To the fullest extent permitted by law, Duonamic disclaims
      all warranties, express or implied, including merchantability, fitness for a particular purpose and
      non-infringement, and does not promise that the service will be uninterrupted, error-free or always available.
    </p>

    <h3 id="t-liability">15. Limitation of liability</h3>
    <p class="caps">
      To the fullest extent permitted by law, Duonamic will not be liable for any indirect, incidental, special,
      consequential or punitive damages, or for lost data, profits or goodwill, arising from your use of the service
      or any arena. Our total liability for any claim relating to the service is limited to the greater of the
      amount you paid us for the service in the 12 months before the claim and US$100.
    </p>
    <p>
      Nothing in these terms limits liability that cannot be limited by law, such as liability for death or personal
      injury caused by gross negligence or wilful misconduct.
    </p>

    <h3 id="t-indemnity">16. Indemnity</h3>
    <p>
      To the extent permitted by law, you agree to defend and indemnify Duonamic against claims, losses and costs
      (including reasonable legal fees) arising from your breach of these terms or your misuse of the service or an
      arena.
    </p>

    <h3 id="t-law">17. Governing law and disputes</h3>
    <p>
      These terms are governed by the laws of the State of California, United States, without regard to its
      conflict-of-law rules. Before bringing a claim, please contact us at
      <a href="mailto:${CONTACT}">${CONTACT}</a> so we can try to resolve it informally within 30 days. If we can't,
      the dispute will be resolved exclusively in the state or federal courts located in California, and you and
      Duonamic consent to their jurisdiction. If you live outside the United States, you keep any rights your local
      consumer laws give you.
    </p>

    <h3 id="t-changes">18. Changes to these terms</h3>
    <p>
      We may update these terms from time to time. We'll change the effective date at the top, and for significant
      changes we'll let you know in the apps before they take effect. If you keep using the service after that, you
      accept the updated terms.
    </p>

    <h3 id="t-contact">19. Contact us</h3>
    <p>Duonamic · <a href="mailto:${CONTACT}">${CONTACT}</a></p>
  </section>
</main>

<footer>© 2026 Duonamic. Arena and Arena Studio are products of Duonamic.</footer>
</body>
</html>
`;
