import Image from "next/image";
import { redirect } from "next/navigation";
import schoolResultsSlate from "./assets/school-results-slate.png";
import { isOperatorAddress } from "./server/operator-session";

const arrowPaths = {
  right: "M5 12h14m-7-7 7 7-7 7",
  "up-right": "M7 17 17 7M7 7h10v10",
  "down-right": "m7 7 10 10M17 7v10H7",
} as const;

function Arrow({ direction }: { direction: keyof typeof arrowPaths }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={arrowPaths[direction]} />
    </svg>
  );
}

export default async function HomePage() {
  if (await isOperatorAddress()) redirect("/platform");
  return (
    <div className="lmx-site">
      <a className="skip-link" href="#top">Skip to content</a>
      <header className="site-header">
        <div className="page-shell site-header-inner">
          <a className="brand-lockup" href="#top" aria-label="LMX home">
            <span className="brand-mark" aria-hidden="true">
              <span />
              <span />
              <span />
              <span />
            </span>
            <span className="brand-name">lmx</span>
            <span className="brand-divider" />
            <span className="brand-descriptor">SCHOOL RESULTS</span>
          </a>

          <nav className="site-nav" aria-label="Main navigation">
            <a href="#platform">The platform</a>
            <a href="#pricing">Per-student pricing</a>
            <a className="landing-cta header-cta" href="/register-school">
              Register your school <Arrow direction="up-right" />
            </a>
          </nav>
        </div>
      </header>

      <main id="top" tabIndex={-1}>
        <section className="hero-section page-shell" aria-labelledby="hero-title">
          <div className="hero-copy">
            <p className="eyebrow">
              <span className="eyebrow-mark" aria-hidden="true" />
              SCHOOL RESULTS, REIMAGINED
            </p>
            <h1 id="hero-title" className="hero-title font-display">
              Every result,
              <span>right where it belongs.</span>
            </h1>
            <p className="hero-description">
              Manage school results in one clear portal, with pricing based on the students your
              school needs to manage.
            </p>
            <div className="hero-actions">
              <a className="landing-cta hero-primary-cta" href="#pricing">
                See how pricing fits <Arrow direction="right" />
              </a>
              <a className="hero-secondary-link" href="#platform">
                Explore the platform <Arrow direction="down-right" />
              </a>
            </div>
            <div className="hero-note">
              <span className="hero-note-rule" />
              <span>Made for the way your school works.</span>
            </div>
          </div>

          <figure className="hero-visual">
            <Image
              className="school-slate-object"
              src={schoolResultsSlate}
              alt="A tilted navy-framed digital slate displaying a school results dashboard with student scores and term averages."
              fetchPriority="high"
              loading="eager"
              unoptimized
            />
            <figcaption className="sr-only">
              LMX brings student assessment and results into one school-ready portal.
            </figcaption>
          </figure>

          <div className="hero-index" aria-hidden="true">
            <span>01 — LMX FOR SCHOOLS</span>
            <span>RESULTS, IN GOOD ORDER</span>
          </div>
        </section>

        <section id="platform" className="platform-section" aria-labelledby="platform-title">
          <div className="page-shell platform-inner">
            <div className="platform-intro">
              <p className="section-kicker">A BETTER VIEW OF EVERY TERM</p>
              <h2 id="platform-title" className="section-title font-display">
                Less chasing.<br />
                More clarity.
              </h2>
            </div>
            <div className="platform-details">
              <p className="platform-lede">
                Keep student results organized, easy to review, and ready when your school needs
                them.
              </p>
              <div className="platform-points">
                <article className="platform-point">
                  <span className="point-number">01</span>
                  <div>
                    <h3>Bring results together</h3>
                    <p>Keep academic records in one clear place.</p>
                  </div>
                </article>
                <article className="platform-point">
                  <span className="point-number">02</span>
                  <div>
                    <h3>See each learner clearly</h3>
                    <p>Review progress without losing the details.</p>
                  </div>
                </article>
                <article className="platform-point">
                  <span className="point-number">03</span>
                  <div>
                    <h3>Work to your school’s rhythm</h3>
                    <p>Manage results around the terms and students you serve.</p>
                  </div>
                </article>
              </div>
            </div>
          </div>
        </section>

        <section id="pricing" className="pricing-section" aria-labelledby="pricing-title">
          <div className="page-shell pricing-inner">
            <p className="section-kicker pricing-kicker">FLEXIBLE BY DESIGN</p>
            <div className="pricing-content">
              <h2 id="pricing-title" className="pricing-title font-display">
                A plan that fits <span>your school.</span>
              </h2>
              <div className="pricing-copy">
                <p>
                  No one-size-fits-all student bundles. LMX pricing follows your student count, so
                  you pay for the learners your school needs to manage.
                </p>
                <div className="pricing-signature">
                  <span className="signature-dot" />
                  <span>Per student. Built around your needs.</span>
                </div>
              </div>
            </div>
          </div>
        </section>
      </main>
    </div>
  );
}
