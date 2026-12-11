// Every sentence the landing page shows (doc 6 wording pass, owner answers Dec 10 2026). Kept apart from the layout so
// the words can be reviewed, and checked by terms.test.mjs, without reading the page code.
import { TERMS } from './terms.ts';

export const LANDING = {
  nav: { home: 'Home', services: 'Services', howTo: TERMS.howToNav, faq: 'FAQ', contact: 'Contact' },
  logIn: TERMS.logIn,
  cta: TERMS.requestAction,

  heroTitle: `Unlock your tech potential. ${TERMS.requestAction} today.`,
  heroText: `Choose a CCIS ${TERMS.faculty} and an open time in their ${TERMS.hours}, and send your request online. You are notified when it is approved or rejected.`,
  heroArtLabel: `Illustration of a ${TERMS.appointment} calendar and code editor`,

  servicesTitle: 'Our Services',
  services: [
    { title: 'Need Academic Advising?', text: 'Course planning, program requirements, and strategies for academic success.' },
    { title: 'Need Capstone & Project Help?', text: 'From capstone proposals to coding issues, get guidance from your faculty members.' },
    { title: 'Need Help With Something Else?', text: `Grades, class schedules, or anything else: request a ${TERMS.appointment} with the right ${TERMS.faculty}.` },
  ],

  howToTitle: TERMS.howToTitle,
  steps: [
    { title: `1. ${TERMS.logIn}`, text: `Log in with your university Google account. If you do not have an account yet, ask the ${TERMS.admin} to create it.` },
    { title: `2. Choose a ${TERMS.faculty} and a time`, text: `Choose a ${TERMS.faculty} and an open time in their ${TERMS.hours}, then write your ${TERMS.purpose} and send the request.` },
    // Owner, Dec 10: no sentence about a changed time until the doc 5 offers (student accepts a new time) are on main.
    { title: `3. Wait for the ${TERMS.faculty}'s answer`, text: `Your request is Pending until the ${TERMS.faculty} approves or rejects it. You are notified either way.` },
  ],

  faqTitle: 'Frequently Asked Questions',
  faqs: [
    {
      q: 'Who can use CCIS Sync?',
      a: `Students, faculty members, Deans and the ${TERMS.admin} of the College of Computing and Information Sciences. You log in with your university Google account, and the ${TERMS.admin} must create your account first.`,
    },
    {
      q: `How do I request a ${TERMS.appointment}?`,
      a: `Log in, choose a ${TERMS.faculty} and an open time in their ${TERMS.hours}, write your ${TERMS.purpose} and send the request. It stays Pending until the ${TERMS.faculty} approves or rejects it, and you are notified of the answer.`,
    },
    {
      q: `Can I cancel a ${TERMS.appointment}?`,
      a: `Yes. You can cancel a Pending or Approved request from your dashboard up to 1 hour before it starts. You give a reason, and the ${TERMS.faculty} is notified.`,
    },
    {
      // The login errors are "No account was found", "not active" and "disabled" (backend/utils/signInPolicy.js);
      // there is no "pending" account, so the question no longer says so.
      q: 'Why can\'t I log in?',
      a: `Your account may not be created yet, or it may not be active. Only the ${TERMS.admin} can create or enable an account. Contact them, then try logging in again.`,
    },
    {
      q: `What if a ${TERMS.faculty} is on leave?`,
      a: `When a ${TERMS.faculty} posts a leave or a meeting, those hours are closed to new requests. Consultation appointments that were already approved are not removed automatically: the ${TERMS.faculty} cancels them, and the affected students are notified.`,
    },
    {
      // Rules from backend/utils/groupRequest.js: up to 3 students, the first request must be Approved, same faculty
      // member, date, time and Purpose, "Others" never groups, joiners start Pending.
      q: `Can I join another student's ${TERMS.appointment}?`,
      a: `Yes, if it is a group session. Up to 3 students can share an approved ${TERMS.appointment} with the same ${TERMS.faculty}, time and ${TERMS.purpose} (a ${TERMS.purpose} of "Others" cannot be shared). When you pick that time you see "Join this consultation" and the spots left. Your request stays Pending until the ${TERMS.faculty} approves it.`,
    },
  ],

  aboutTitle: 'About Us',
  aboutText: `CCIS Sync is the Faculty Consultation Appointment System of CCIS, built by students for students. It makes requesting a ${TERMS.appointment} simple, fast and clear for the whole college.`,
  about: [
    { t: 'Our Mission', d: `To make it easy for students to request ${TERMS.appointments} with faculty members.` },
    { t: 'Our Team', d: 'Built by "Alpha Drive," a student development team from the College of Computing and Information Sciences.' },
    { t: 'Our Values', d: "Reliability, accessibility, and respect for everyone's time." },
  ],

  footerPrompt: `Ready to request a ${TERMS.appointment}?`,

  modalTitle: 'Log in to CCIS Sync',
  modalIntro: `Log in with your university Google account. Every account (student, ${TERMS.faculty}, Dean) is created by the ${TERMS.admin} first.`,
  modalDomain: 'Use your @antiquespride.edu.ph account',
  helpTitle: 'Account help',
  helpText: `No account yet, or cannot log in? Ask the ${TERMS.admin} to create your account or to help you log in.`,

  loggedIn: 'Logged in',
  logInFailed: 'Could not log in',
  logInRetry: 'Could not log in. Please try again.',
} as const;
