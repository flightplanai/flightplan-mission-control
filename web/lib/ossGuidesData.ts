export interface OssGuideStep {
  title: string;
  body: string;
  image: string;
  imageAlt: string;
  caption: string;
  callouts: string[];
  expectedResult: string;
}

export interface OssGuideFaq {
  q: string;
  a: string;
}

export interface OssGuide {
  slug: string;
  category: string;
  title: string;
  audience: "beginner" | "intermediate" | "advanced" | string;
  summary: string;
  keywords: string[];
  readingMinutes: number;
  prerequisites: string[];
  routesCovered: string[];
  steps: OssGuideStep[];
  faq: OssGuideFaq[];
  relatedSlugs: string[];
}

export const OSS_GUIDES: OssGuide[] = [
  {
    "slug": "first-run-setup-create-admin",
    "category": "Getting started",
    "title": "First-run setup: create your admin account and sign in",
    "audience": "beginner",
    "summary": "Create the first administrator account at /setup on a fresh Mission Control install, understand local session bearer tokens in plain English, and sign back in at /login.",
    "keywords": [
      "first run setup",
      "/setup",
      "/login",
      "create admin account",
      "administrator password",
      "sign in",
      "bearer token",
      "session token",
      "local login",
      "already initialized",
      "password requirements",
      "sign out"
    ],
    "readingMinutes": 6,
    "prerequisites": [
      "A running Mission Control web panel (default http://localhost:3100) and API (http://localhost:4100).",
      "A fresh installation with no users yet to create a new admin, or an existing admin email and password."
    ],
    "routesCovered": [
      "/setup",
      "/login"
    ],
    "steps": [
      {
        "title": "Open the /setup page in your browser",
        "body": "Go to /setup on your Mission Control web address (for example http://localhost:3100/setup). On a brand-new install this page shows the heading \"Set up Mission Control\" and the account-creation form. First-run setup is intentionally one-time: the screenshot here was captured after an administrator already existed, so the form is replaced by a calm informational notice saying \"This instance already has an administrator account. Setup is only available on a fresh installation.\" Seeing that notice is not an error — it simply means your instance is ready and you should sign in instead.",
        "image": "/guides/first-run-setup-create-admin/step-1.webp",
        "imageAlt": "Setup page on an initialized instance showing the Set up Mission Control heading and Go to sign in link",
        "caption": "The /setup screen once an admin exists: setup runs only once, and the card links straight to sign-in.",
        "callouts": [
          "1: The Set up Mission Control card heading; on a fresh install the form appears right below it.",
          "2: Go to sign in takes you to /login when setup has already been completed."
        ],
        "expectedResult": "You should see either the fresh admin creation form (new install) or the already-initialized notice with sign-in links."
      },
      {
        "title": "Fill in your name, email and password on a fresh install",
        "body": "On a fresh installation, fill out the form under \"Set up Mission Control\". \"Your name\" is optional and only sets the display name shown in the panel (its placeholder example is Ada Lovelace). \"Email\" is required and must be a valid address — the check asks for an @ sign and a dot in the domain. \"Password\" must be at least 8 characters and stays stored locally on this installation; the hint under it explains that it is never shared with connectors. Use the eye icon to show or hide your typing, then type the same password again in \"Confirm password\" and click \"Create admin account\". The card below lists the exact labels from the page source because our captured server already had an admin.",
        "image": "/guides/first-run-setup-create-admin/step-2.webp",
        "imageAlt": "Reference card listing the exact fresh-install setup form labels, placeholders and validation messages",
        "caption": "Exact field labels and rules on a fresh /setup form, taken from the panel's setup page source.",
        "callouts": [],
        "expectedResult": "You should see the account created and land straight on the Overview page without visiting /login manually."
      },
      {
        "title": "Understand your local session token and one-time protection",
        "body": "When setup succeeds, Mission Control returns a session bearer token and saves it in your browser storage under the key fmc_token (along with basic profile details under fmc_user). A bearer token is like a wristband: after you prove your password once, the browser presents that token to the API on later requests to prove it is your session. It lives in this browser only — another browser or a private window will ask you to sign in again. This one-time check also protects setup itself: once a user exists, further setup attempts are refused with HTTP 409.",
        "image": "/guides/first-run-setup-create-admin/step-3.webp",
        "imageAlt": "Terminal card showing auth status check and setup API request with localStorage token note",
        "caption": "The unauthenticated status check and the setup request behind Create admin account, with placeholder values.",
        "callouts": [
          "1: The panel's Create admin account button sends this same POST to /api/auth/setup; a second run is refused once a user exists."
        ],
        "expectedResult": "You should understand why a second setup attempt returns 409 and where your browser keeps its session token."
      },
      {
        "title": "Use /login to sign back in",
        "body": "After signing out, or when opening Mission Control in a fresh browser, go to /login. If the instance has no user at all, the page checks status and redirects you to /setup automatically. Otherwise enter your Email and Password and click \"Sign in\". The eye icon beside Password switches between \"Show password\" and \"Hide password\" so you can check for typos. A wrong email and password pair shows \"That email and password combination is not valid.\" At the bottom of the card, the link \"Create the admin account\" takes first-time users back to /setup.",
        "image": "/guides/first-run-setup-create-admin/step-4.webp",
        "imageAlt": "Reference card for the Sign in form labels, placeholders, button and login API request",
        "caption": "The /login form fields and the matching API call; values shown here are safe placeholders.",
        "callouts": [],
        "expectedResult": "You should be redirected to Overview (or the safe local page in ?next=) once your credentials are accepted."
      },
      {
        "title": "Know where you land — and why /login skips the form when signed in",
        "body": "When your browser already holds a valid session token, visiting /login checks it with the server and redirects straight into the panel. That is why the screenshot below — captured from the /login route on an already signed-in browser — shows the Overview page rather than the login form, which is expected behavior. After a real sign-in you also land on Overview, or on the local page named by a safe ?next= parameter. At the top right you can confirm which display name and role you are using before doing admin work.",
        "image": "/guides/first-run-setup-create-admin/step-5.webp",
        "imageAlt": "Overview dashboard shown after visiting /login with an active session, with user role and Sign out button",
        "caption": "Visiting /login with a valid session redirects to the panel — here Overview with your account details top right.",
        "callouts": [],
        "expectedResult": "You should land on Overview (or your ?next= destination) and see your account name and role at the top right."
      },
      {
        "title": "Sign out safely and pick your next first-run step",
        "body": "On a shared machine, click \"Sign out\" at the top right when you are done. Mission Control makes a best-effort call to end the server session, removes fmc_token and your saved user profile from this browser, and returns you to /login. Local authentication has no self-service email password reset, so keep your password somewhere safe; host-level recovery is covered in the repository docs. Ready to put agents to work? The built-in Docs hub at /docs offers how-to guides and links to the reference manual at /docs/reference, and the Launch wizard at /launch walks you from an empty workspace to a queued task in four guided steps.",
        "image": "/guides/first-run-setup-create-admin/step-6.webp",
        "imageAlt": "Launch wizard page header and four step buttons for Project, Agent, First task and Review and launch",
        "caption": "The Launch wizard at /launch is a natural next stop once your admin account is signed in.",
        "callouts": [
          "1: Step 1. Project is active first; later steps unlock as you advance.",
          "2: Step 4. Review & launch summarizes the project, queued task and agent."
        ],
        "expectedResult": "You should return to the Sign in page after clicking Sign out, with the session token removed from this browser."
      }
    ],
    "faq": [
      {
        "q": "Why does /setup say my instance already has an administrator account?",
        "a": "First-run setup is deliberately one-time. Once any user account exists, Mission Control blocks further admin creation on /setup and the API returns status 409. Click Go to sign in (or Sign in under Already initialized?) and use your existing credentials at /login."
      },
      {
        "q": "What is a session bearer token in plain English?",
        "a": "It is a secret session credential your browser receives after you sign in with your password. Your browser sends it to the API on subsequent requests to prove your session. It is stored in localStorage as fmc_token in this browser only, and signing out clears it."
      },
      {
        "q": "Can I reset a forgotten admin password by email?",
        "a": "No self-service reset email is built in — the local auth mode supports only local accounts without email invitations or password-reset mail. Recover an admin account from the host machine using the repository documentation."
      }
    ],
    "relatedSlugs": [
      "mission-control-overview-tour",
      "guided-launch-wizard-and-onboarding",
      "connect-an-agent-wizard",
      "open-source-docs-center"
    ]
  },
  {
    "slug": "mission-control-overview-tour",
    "category": "Getting started",
    "title": "Your Mission Control overview page explained",
    "audience": "beginner",
    "summary": "A plain-English tour of the Mission Control Overview page (/): the five KPI cards, Recent audit activity, Quick actions, and the three things to click first.",
    "keywords": [
      "overview page",
      "dashboard tour",
      "KPI cards",
      "pending approvals",
      "quick actions",
      "recent audit activity",
      "open tasks count",
      "create a project",
      "register an agent",
      "refresh overview",
      "needs a decision",
      "workspace summary"
    ],
    "readingMinutes": 5,
    "prerequisites": [
      "A signed-in local account on Mission Control (see the first-run setup guide if you have not created one yet)."
    ],
    "routesCovered": [
      "/",
      "/projects",
      "/agents",
      "/approvals",
      "/audit",
      "/settings/mcp",
      "/board"
    ],
    "steps": [
      {
        "title": "Get your bearings on the Overview page",
        "body": "Open Mission Control at / — the first item in the left sidebar, labeled Overview, is highlighted while you are here. The page subtitle sums it up: \"Your projects, agents, open tasks and pending approvals at a glance. Refreshes automatically while this tab is visible.\" Five KPI cards (four are clickable links) run across the top: Projects (\"Active mission workspaces\"), Agents (\"Registered workers\"), Open tasks (\"Not done, failed or cancelled\"), Pending approvals (\"Waiting on a human decision\" when above zero, highlighted in amber), and Unread messages (\"Across project and task chat\"). Above them sit an \"Updated just now\" timestamp and a Refresh button; the page also reloads itself every 20 seconds while this tab is visible. Below the cards are a wide Recent audit activity feed on the left and Quick actions plus (when approvals are waiting) a Needs a decision card on the right. New to the page? Your three best first clicks are: clear Pending approvals if it is above zero, open Quick actions → Create a project (or the Projects card), and then Register an agent (or the Agents card).",
        "image": "/guides/mission-control-overview-tour/step-1.webp",
        "imageAlt": "Full Mission Control Overview page showing five KPI cards, Recent audit activity, Quick actions and Needs a decision",
        "caption": "The Overview page (/) in a workspace with 3 projects, 4 agents, 8 open tasks and 2 approvals waiting.",
        "callouts": [],
        "expectedResult": "You should see the Overview heading, five KPI summary cards, a Recent audit activity feed and Quick actions on the right."
      },
      {
        "title": "First click #1: check Pending approvals and Needs a decision",
        "body": "When agents are working, Pending approvals is often the most urgent card on the screen. It links to /approvals and turns amber when requests are waiting on a human. Just below Quick actions you may also see a \"Needs a decision\" card — shown in this screenshot — which explains how many approvals are waiting and links out with \"Review approvals →\". As the card notes, approvals do not halt the server by themselves, but agents waiting on an answer will stay parked until you decide. Above it sits the fourth Quick actions row, \"Connect via MCP\" (\"Tools, tokens, endpoint\"), which opens /settings/mcp if you are ready to connect an external MCP client instead.",
        "image": "/guides/mission-control-overview-tour/step-2.webp",
        "imageAlt": "Lower Overview crop showing Connect via MCP link and the Needs a decision card with Review approvals link",
        "caption": "The right-hand column on Overview: Connect via MCP above and Needs a decision with Review approvals below.",
        "callouts": [
          "1: Connect via MCP opens MCP settings (/settings/mcp) for assistant and tool connections.",
          "2: Review approvals opens /approvals where you can approve or reject pending requests."
        ],
        "expectedResult": "You should understand when to click Review approvals first and how to reach MCP settings from the Quick actions column."
      },
      {
        "title": "First click #2: open Projects and create a place for work",
        "body": "Click the Projects KPI card or \"Create a project\" in Quick actions and you arrive on the Projects page (/projects) shown here. Projects are containers that group tasks, chat and approvals around one mission and let you assign the agents allowed to work on it. Use \"New project\" at the top right to create a workspace, \"Refresh\" to reload the list, or \"Search projects\" and the \"All statuses\" dropdown to narrow what is displayed. The screenshot shows three Active projects (Security Hardening, Mobile App 2.0 and Website Launch 2027). Note that the \"Open tasks\" KPI card also links to /projects; for a board view of individual tasks themselves, use Task board (/board) in the sidebar.",
        "image": "/guides/mission-control-overview-tour/step-3.webp",
        "imageAlt": "Projects page header with New project and Refresh buttons, search box, status filter and three project cards",
        "caption": "The Projects page reached from the Projects KPI or Create a project quick action.",
        "callouts": [],
        "expectedResult": "You should see your project list with a New project button and search and status filters above the cards."
      },
      {
        "title": "First click #3: open Agents and see which workers are online",
        "body": "Click the Agents KPI card or \"Register an agent\" in Quick actions to open /agents. The header says it well: register local or remote agents, bind a model and issue scoped bearer tokens, with status reflecting the last authenticated heartbeat. Use the cyan \"New agent\" button to register a worker manually, or use pairing (see the Connect wizard guide) to onboard one with a one-time code. In this capture all four registered agents — including Scribe Docs, Sentinel Reviewer and Forge Builder — show Never Connected because none has sent its first heartbeat yet. The All statuses dropdown filters by states such as online, stale, offline, never connected and disabled.",
        "image": "/guides/mission-control-overview-tour/step-4.webp",
        "imageAlt": "Agents page header with Refresh, New agent, search and status filter and agent cards marked Never Connected",
        "caption": "The Agents page at /agents showing registered workers and their connection status.",
        "callouts": [],
        "expectedResult": "You should see the Agents heading, a New agent button, status filter and your registered agent cards."
      },
      {
        "title": "Read Recent audit activity and use Quick actions shortcuts",
        "body": "Back on Overview, the middle band puts two workhorses side by side. \"Quick actions\" collects four common next steps with plain-English hints: \"Create a project\" (\"Group tasks and chat\" → /projects), \"Register an agent\" (\"Issue a scoped token\" → /agents), \"Request approval\" (\"Keep a human in the loop\" → /approvals), and \"Connect via MCP\" (\"Tools, tokens, endpoint\" → /settings/mcp). Beside it, \"Recent audit activity\" lists the latest recorded events across this instance (up to 10) with event type, actor and target metadata plus relative timestamps such as 1m ago. The \"Audit log →\" link opens the full log at /audit. One thing to know: Overview does not have a separate recent-tasks table — this feed mixes approval, task, token and settings events (here all visible entries are approval requests and decisions). To see recent tasks and their statuses directly, open Task board (/board) in the sidebar.",
        "image": "/guides/mission-control-overview-tour/step-5.webp",
        "imageAlt": "Overview middle crop showing Recent audit activity feed on the left and Quick actions rows on the right",
        "caption": "Recent audit activity beside Quick actions on the Overview page; rows link straight to their screens.",
        "callouts": [
          "1: Create a project shortcut row inside Quick actions.",
          "2: Register an agent shortcut row just below it."
        ],
        "expectedResult": "You should recognize the four Quick actions destinations and know that Recent audit activity is an event feed rather than a task list."
      },
      {
        "title": "Follow through to Approvals and the full audit trail",
        "body": "When you click Review approvals (or the Request approval shortcut), you land on the Approvals page (/approvals) shown here. Status tabs let you filter by Pending, Approved, Rejected, Expired, Cancelled or All with live counts beside each label — here Pending 2 and All 4. Click a request in the list below these tabs to review its details and decide on it, or use \"Request approval\" to submit a new human-in-the-loop request yourself. \"Decision history\" and \"Refresh\" sit next to it. Every decision you make is recorded in the append-only audit log, which you can browse in full via the Audit log link on Overview or at /audit.",
        "image": "/guides/mission-control-overview-tour/step-6.webp",
        "imageAlt": "Approvals page header showing Request approval, Decision history, Refresh and status filter tabs",
        "caption": "The Approvals page at /approvals with status filter tabs and a Request approval button.",
        "callouts": [],
        "expectedResult": "You should see Approvals with Pending, Approved and other status tabs and the Request approval button."
      }
    ],
    "faq": [
      {
        "q": "Does the Overview page show my most recent tasks?",
        "a": "Not as a dedicated task list. It shows an Open tasks count card (which links to /projects) and a Recent audit activity feed of recorded system events, which can include task events alongside approvals, tokens and settings changes. For task titles, statuses and drag-and-drop, open Task board (/board)."
      },
      {
        "q": "How often does Overview update its numbers?",
        "a": "It reloads automatically every 20 seconds while the browser tab is visible, and again when you switch back to a stale tab. You can also click the Refresh button next to Updated just now at any time."
      },
      {
        "q": "Which three things should I click first after signing in?",
        "a": "First check Pending approvals (or Review approvals) if it is non-zero so waiting agents get an answer. Second, open Create a project or the Projects card to pick a mission workspace. Third, open Register an agent or the Agents card to connect a worker and issue a token."
      }
    ],
    "relatedSlugs": [
      "first-run-setup-create-admin",
      "guided-launch-wizard-and-onboarding",
      "connect-an-agent-wizard",
      "configure-projects-and-repos",
      "approvals-human-in-the-loop"
    ]
  },
  {
    "slug": "guided-launch-wizard-and-onboarding",
    "category": "Getting started",
    "title": "Use the guided Launch wizard and onboarding checklist",
    "audience": "beginner",
    "summary": "Walk from zero to a working agent with the four-step Launch wizard at /launch and the local-agent onboarding reference and safety checklist at /onboarding.",
    "keywords": [
      "launch wizard",
      "/launch",
      "/onboarding",
      "onboarding checklist",
      "first task",
      "pair new agent",
      "create task and review",
      "mark complete",
      "reset wizard",
      "one-time pairing",
      "environment variables",
      "agent config file"
    ],
    "readingMinutes": 6,
    "prerequisites": [
      "A signed-in workspace account on Mission Control. Only workspace admins can mint new agent pairing codes.",
      "For running a local agent on another machine: Python 3.9 or newer and the fmc CLI installed from this checkout."
    ],
    "routesCovered": [
      "/launch",
      "/onboarding",
      "/connect",
      "/agents",
      "/projects"
    ],
    "steps": [
      {
        "title": "Open /launch and complete wizard Step 1 (Project)",
        "body": "Click \"Launch wizard\" in the left sidebar (or open /launch). The heading reads \"Four steps from an empty workspace to an agent working on a task\" above four tracker buttons: \"1. Project\", \"2. Agent\", \"3. First task\" and \"4. Review & launch\". Only steps you have reached are clickable — later ones stay dimmed — and progress is saved per user on the server so you can refresh and resume (a Saved timestamp appears at top right). Under \"Step 1 — Choose or create a project\", click an existing project card (a teal check marks your selection) or type a name under \"Create a new project\". Typing a new name reveals a \"Create & continue\" button beside the input and a hint that Next creates this project and moves to Step 2. Click \"Next\" at the bottom right to continue (\"Back\" is disabled on Step 1).",
        "image": "/guides/guided-launch-wizard-and-onboarding/step-1.webp",
        "imageAlt": "Full Launch wizard page on Step 1 showing four step buttons, project cards and Back and Next buttons",
        "caption": "The Launch wizard at /launch on Step 1, showing existing project cards and the new-project input.",
        "callouts": [
          "1: The 1. Project tab is active first; steps 2 to 4 unlock as you advance.",
          "2: The Next button at the bottom right validates your project choice and advances."
        ],
        "expectedResult": "You should see Step 1 active with a project card selected or a new project name entered."
      },
      {
        "title": "Wizard Step 2 (Agent): choose an existing worker or pair a new one",
        "body": "Wizard Step 2 is titled \"Step 2 — Connect or choose an agent\" and lists a card for each registered agent with its role and status. Pick one and click Next, or click \"Pair new agent\" in the card header — that button opens the Connect page (/connect) shown here so you can mint a one-time pairing code and run it on your agent host. When pairing finishes, return to /launch (notice the \"Launch wizard\" button right at the top right of Connect) and click \"Refresh\" beside \"Pair new agent\" to reload the agent list. Admins see a tip describing this exact loop; non-admin users see a notice that only workspace admins can mint enrollment codes, but can still pick an existing agent and launch now. Use Back or an earlier numbered tab to return to Project without losing your saved draft.",
        "image": "/guides/guided-launch-wizard-and-onboarding/step-2.webp",
        "imageAlt": "Connect page header with Onboarding guide and Launch wizard buttons and the mint enrollment code panels",
        "caption": "Clicking Pair new agent in wizard Step 2 opens this Connect page; Launch wizard brings you back.",
        "callouts": [],
        "expectedResult": "You should be able to choose an agent card in the wizard or open /connect to pair one and refresh back on /launch."
      },
      {
        "title": "Wizard Steps 3 and 4: define the task, review and mark complete",
        "body": "Step 3 (\"Step 3 — Define the first task\") asks for a required \"Task title\", optional \"Description / instructions\" and an \"Assignee agent\" dropdown (pre-filled with your Step 2 choice) and shows the target project. Clicking \"Create task & review\" immediately creates the task with status queued and assigned to that agent, then opens Step 4. If a task ID is already saved on the draft, the wizard shows an info note with that ID and labels the button \"Continue to summary\" instead, preventing a duplicate task. Step 4 (\"Step 4 — Review & launch\") displays three link cards — \"Open project →\" (to the project), \"Open task →\" (to the task detail page) and \"Message agent →\" (to chat with the agent at /messages?agent_id=...) — plus a monospace summary. Click \"Mark complete\" to save completion and turn the button into \"Completed\" with a confirmation that your first task is queued, or \"Reset wizard\" to clear progress and return to step 1. This card lists the exact source labels because our captured browser session was on Step 1.",
        "image": "/guides/guided-launch-wizard-and-onboarding/step-3.webp",
        "imageAlt": "Reference card listing exact Step 3 task fields and Step 4 review and completion buttons",
        "caption": "Exact field and button labels for wizard Steps 3 and 4, verified against the launch page source.",
        "callouts": [],
        "expectedResult": "You should reach Step 4 with a queued task and working links to the project, task and agent chat."
      },
      {
        "title": "Inspect the task your launch just queued",
        "body": "When you click \"Open task →\" on the wizard review card, Mission Control opens the task detail page (/tasks/<task-id>) — an example from the sample workspace is shown here. Near the top you will see your task title and a \"Status & workflow\" panel explaining that transitions are pushed live to the board, with status options including queued, in progress, review, blocked, done, failed and cancelled. The details sidebar lists the task ID, project, assignee (your chosen agent) and run consumption. From here you can confirm the task really was queued for the right agent, follow its status as the agent picks it up, or use \"Back to board\" to see it on the Kanban board alongside your other tasks.",
        "image": "/guides/guided-launch-wizard-and-onboarding/step-4.webp",
        "imageAlt": "Task detail page showing title, Status and workflow queued option, task ID and assignee fields",
        "caption": "A task detail page like the one opened by Open task → from the review step (example workspace task shown).",
        "callouts": [],
        "expectedResult": "You should see a task detail page with status controls and an Assignee field matching your chosen agent."
      },
      {
        "title": "Use /onboarding as your standalone setup reference",
        "body": "While /launch is the interactive wizard, /onboarding (\"Onboard a local agent\") is a static reference page to keep open on the machine that will run the agent. Its header offers two shortcut buttons — \"Mint pairing code\" (goes to /connect) and \"Launch wizard\" (goes back to /launch) — and a blue info banner reminds you that the page makes no authenticated API calls and that you must replace placeholder values such as fpair_paste_minted_code_here before running commands. Section \"1. Secretless one-time pairing (recommended)\" gives three steps: an admin mints an fpair_ code on Connect with a short lifetime and least-privilege scopes; you copy the raw code immediately (the server stores only its SHA-256 hash); and you run the one-line fmc agent pair command on the agent host within its lifetime — no admin session is needed on the agent machine. Each command block has a \"Copy\" button, and a footer line notes the fmc agent enroll alias and --output flag for choosing a custom config path.",
        "image": "/guides/guided-launch-wizard-and-onboarding/step-5.webp",
        "imageAlt": "Full Onboarding page showing static reference banner and secretless pairing section with copyable command",
        "caption": "The /onboarding reference page: pairing instructions and commands with safe placeholder values.",
        "callouts": [],
        "expectedResult": "You should see the static reference banner, the pairing steps and the fmc agent pair command with a Copy button."
      },
      {
        "title": "Check the alternatives and the safety checklist on /onboarding",
        "body": "Below pairing, /onboarding lists two token-based alternatives. Section \"2. Environment variables\" (shown here) sets FMC_API_URL, FMC_AGENT_TOKEN, FMC_HANDLER (FMC_HANDLER_TYPE also works) and optional FMC_AGENT_ID or FMC_AGENT_NAME, then runs fmc agent run — useful for containers and systemd units. Section \"3. Agent JSON config file\" saves the same settings to ~/.config/fmc/agent.json (or the FMC_AGENT_CONFIG path): keep the folder at mode 700 and the file at mode 0600, then start with fmc agent run --config ~/.config/fmc/agent.json. Further down, \"Compatibility & runtime behavior\" notes Python 3.9+ (with httpx 0.27+) for the agent runtime and the install command python -m pip install ./agent ./cli, and the \"Safety checklist\" card recommends keeping the five default scopes, short-lived codes, mode 0600 token files, localhost or TLS binding, and rotating tokens by revoking old ones. Verify your config with one cycle using fmc agent run --once before running continuously.",
        "image": "/guides/guided-launch-wizard-and-onboarding/step-6.webp",
        "imageAlt": "Onboarding Environment variables card listing FMC runtime variables and a Copy button on the export block",
        "caption": "Section 2 Environment variables on /onboarding, with the export block and its Copy button.",
        "callouts": [
          "1: Section 2 Environment variables — one of the three supported connection methods.",
          "2: The Copy button on the code block copies the whole environment export snippet."
        ],
        "expectedResult": "You should find the environment variable block, config file method and Safety checklist on /onboarding."
      }
    ],
    "faq": [
      {
        "q": "Will refreshing the Launch wizard lose my progress?",
        "a": "No. Step changes, Back clicks and completion are saved per user on the server, and the wizard restores your saved step and draft when it loads. If saving fails you see a warning and can keep working locally."
      },
      {
        "q": "What is the difference between /launch and /onboarding?",
        "a": "/launch is an interactive four-step wizard that creates your project (if new), picks or pairs an agent and queues a real first task. /onboarding is static reference material with copyable pairing, environment-variable and JSON-config examples plus a safety checklist — it creates nothing itself."
      },
      {
        "q": "Can a non-admin user complete the Launch wizard?",
        "a": "Yes, provided at least one agent already exists to choose. Non-admins see a notice that only workspace admins can mint enrollment codes and can launch a task on an existing agent without pairing a new one."
      }
    ],
    "relatedSlugs": [
      "first-run-setup-create-admin",
      "connect-an-agent-wizard",
      "mission-control-overview-tour",
      "configure-projects-and-repos",
      "install-fmc-cli-and-login"
    ]
  },
  {
    "slug": "connect-an-agent-wizard",
    "category": "Getting started",
    "title": "Connect your first agent with the Connect wizard",
    "audience": "beginner",
    "summary": "Mint a short-lived, one-time pairing code on /connect, run the fmc pairing command on your agent host, and verify and revoke codes safely.",
    "keywords": [
      "connect agent",
      "/connect",
      "pairing code",
      "pairing command",
      "fmc agent pair",
      "one-time code",
      "enrollment code",
      "token scopes",
      "revoke pairing code",
      "agent token 0600",
      "pair new agent",
      "mint pairing code"
    ],
    "readingMinutes": 5,
    "prerequisites": [
      "Signed in with a workspace admin account (only admins can mint, list or revoke pairing codes).",
      "An agent machine with the fmc CLI installed that can reach your Mission Control URL."
    ],
    "routesCovered": [
      "/connect",
      "/live",
      "/agents",
      "/onboarding",
      "/launch"
    ],
    "steps": [
      {
        "title": "Open Connect an agent and understand what a pairing code is",
        "body": "Open /connect directly, click \"Connect agent\" in the left sidebar (under the System section), click \"Pair new agent\" in Launch wizard Step 2, or use \"Mint pairing code\" on /onboarding. The page is titled \"Connect an agent\" with the tagline \"Mint a one-time pairing code, run one command on the agent host, and store the issued token with mode 0600\", plus shortcut buttons \"Onboarding guide\" and \"Launch wizard\". A pairing code (it starts with fpair_) is a temporary, single-use voucher. Instead of typing an admin password or pasting an agent token onto a new machine, the agent host hands this voucher to Mission Control once over an unauthenticated HTTP POST and receives its own long-lived agent bearer token in return. Because the voucher expires and works only once, it is much safer to move around than a permanent credential. Note that this page requires an admin role: non-admins see an \"Admin permission required\" card with links to read the onboarding guide or choose an existing agent in Launch wizard.",
        "image": "/guides/connect-an-agent-wizard/step-1.webp",
        "imageAlt": "Full Connect an agent page showing Mint enrollment code form and Recent enrollment codes panel",
        "caption": "The Connect page at /connect: mint form on the left, metadata-only code history on the right.",
        "callouts": [],
        "expectedResult": "You should see the Connect an agent page with the Mint enrollment code form and Recent enrollment codes card."
      },
      {
        "title": "Choose a label, target agent and short lifetime",
        "body": "The left card \"Mint enrollment code\" says \"Safe runtime scopes are selected by default\" and starts with three fields. \"Label / new agent name\" is optional when creating a new worker: new agents get this name, or \"Paired agent\" if you leave it blank. Leave \"Bind to an existing agent\" on its default \"Create a new agent on claim\" to register a fresh worker when the code is claimed, or pick an existing agent from the dropdown (listed with its status) to issue a token for that worker instead — when bound, your label identifies the issued token. \"Lifetime\" controls how long the code stays claimable: 15 minutes, 30 minutes (the default shown), 1 hour, 2 hours, 4 hours or 24 hours. Why does a code expire quickly? Until it is used, anyone holding it could claim an agent token, so a short lifetime keeps that exposure window small; after expiry it cannot be claimed.",
        "image": "/guides/connect-an-agent-wizard/step-2.webp",
        "imageAlt": "Mint form showing Bind to an existing agent and Lifetime dropdowns plus Token scopes start",
        "caption": "Middle of the mint form: target-agent binding, Lifetime set to 30 minutes, and the start of Token scopes.",
        "callouts": [],
        "expectedResult": "You should see your chosen label, Create a new agent on claim (or a bound agent), and a Lifetime such as 30 minutes."
      },
      {
        "title": "Check Token scopes and click Generate one-time code",
        "body": "Below Lifetime is the \"Token scopes\" checklist. Five least-privilege runtime scopes are already ticked for you: tasks:read, tasks:write, messages:read, messages:write and approvals:request — enough for an agent to claim and update tasks, exchange messages and ask for human approvals. Extra scopes such as approvals:read (visible unchecked here), directives:read and directives:write sit further down the list; leave them off unless the worker truly needs them. An agent token can only do what its scopes allow, and agent tokens are separate from your personal user session token. Below the scope list is the full-width \"Generate one-time code\" button (just below this crop) — click it to mint your code.",
        "image": "/guides/connect-an-agent-wizard/step-3.webp",
        "imageAlt": "Token scopes checklist with default scopes checked and approvals:read unchecked",
        "caption": "Token scopes on /connect: default runtime scopes checked, optional extras like approvals:read left off.",
        "callouts": [
          "1: Default scopes like tasks:write are pre-checked in the mint form.",
          "2: Optional scopes like approvals:read are left unchecked until you tick them."
        ],
        "expectedResult": "You should see the five default scopes checked and be ready to click Generate one-time code below them."
      },
      {
        "title": "Copy the one-time code and run the fmc pairing command",
        "body": "After minting, a success banner says \"One-time code minted. It will not be shown again after you leave this page\" and a highlighted \"Save this pairing code now\" card appears above the form (not shown in the pre-captured screenshots, which had zero codes minted — the terminal card below reproduces the exact flow from source). Copy the raw code with \"Copy code\" or, easier, click \"Copy command\" and paste the whole command onto the agent host within the lifetime. The card shows an exact Expires timestamp and a Prefix for reference, plus a \"Dismiss code\" button that only hides the card from your screen (it does not revoke an unclaimed code). The command uses fmc agent pair --code <code> --api-url <origin>, where the UI fills --api-url with your browser origin — so copying rather than retyping avoids a wrong URL. It claims the code without a login token and writes ~/.config/fmc/agent.json with mode 0600 (only the file owner can read or write it). Only the SHA-256 hash of the code is stored on the server, which is why the raw value can never be displayed again.",
        "image": "/guides/connect-an-agent-wizard/step-4.webp",
        "imageAlt": "Terminal card showing Save this pairing code now notes and the fmc agent pair command with placeholders",
        "caption": "The pairing command the UI generates (with a safe placeholder code) and its fmc agent enroll alias.",
        "callouts": [],
        "expectedResult": "You should see the pairing command finish on the agent host with a saved config file at ~/.config/fmc/agent.json."
      },
      {
        "title": "Confirm your agent is talking to Mission Control",
        "body": "Once pairing succeeds and you start the runtime on the agent host (it uses the token saved by pairing when you run fmc agent run, or test one cycle first with fmc agent run --once), check that Mission Control sees it. Open Live at /live (shown here); its page header has an \"Agent roster\" button that links to /agents and a \"Connect agent\" button if you want to pair another worker. Notice the green \"Live SSE\" indicator and the note that the snapshot refreshes automatically every 6 seconds and on SSE events. The summary cards just below this header track Active sessions, Online agents, Tokens consumed and Run cost — until a runtime starts and sends heartbeats, Online agents stays 0 and workers show Never Connected. The Agents page (/agents) likewise flips a worker from Never Connected to online once its authenticated heartbeats arrive, and later to stale or offline if they stop.",
        "image": "/guides/connect-an-agent-wizard/step-5.webp",
        "imageAlt": "Live sessions page header with Live SSE pill, Agent roster and Connect agent buttons and refresh note",
        "caption": "The Live page at /live: watch online agent counts update once your paired runtime starts heartbeating.",
        "callouts": [],
        "expectedResult": "You should see your paired agent appear with recent heartbeat activity and online status once its runtime is running."
      },
      {
        "title": "Track and revoke codes in Recent enrollment codes",
        "body": "Back on /connect, the right-hand card \"Recent enrollment codes\" tracks every code you have minted. As its subtitle says, it keeps \"metadata only, never raw codes\" — you can never read a lost raw code back from this table. In our capture no codes exist yet, so it shows the \"No enrollment codes yet\" empty state; once you mint codes, a table lists Prefix, Label, Status, Expires, Scopes count and an Action column. Status badges distinguish Active, Claimed, Expired and Revoked codes. For an Active code you no longer plan to use, click the red \"Revoke\" button in its Action cell — Mission Control marks it revoked immediately so it cannot be claimed, and shows a confirmation with its prefix. Click \"Refresh\" (top right of the card) to reload the list.",
        "image": "/guides/connect-an-agent-wizard/step-6.webp",
        "imageAlt": "Recent enrollment codes card header with Refresh button and metadata-only subtitle",
        "caption": "Recent enrollment codes stores prefixes and metadata only — never raw pairing codes.",
        "callouts": [
          "1: Refresh reloads code metadata and statuses; active codes get a Revoke action in the table."
        ],
        "expectedResult": "You should see Recent enrollment codes update after Refresh, with prefixes, statuses and expiry times for any codes you minted."
      }
    ],
    "faq": [
      {
        "q": "Why can I not see the full pairing code again after leaving the page?",
        "a": "By design. The server stores only a SHA-256 hash of the pairing code and keeps only its short prefix for display. The raw code appears once in the Save this pairing code now card; if you lose it before use, revoke the Active code in Recent enrollment codes and mint a fresh one."
      },
      {
        "q": "Does the agent machine need an admin login to pair?",
        "a": "No. That is the point of one-time pairing: the agent host calls the unauthenticated claim endpoint with the short-lived fpair_ code and receives its own agent bearer token, which is saved to ~/.config/fmc/agent.json with mode 0600."
      },
      {
        "q": "What happens if I click Dismiss code instead of Revoke?",
        "a": "Dismiss code only hides the one-time code card from the current screen. It does not cancel the enrollment code on the server — an unclaimed code stays Active until it expires or you click Revoke on its row in Recent enrollment codes."
      },
      {
        "q": "Why does the pairing command show 127.0.0.1 or a port I do not recognize?",
        "a": "The UI builds --api-url from window.location.origin — the exact web address and port you used to open Mission Control in your browser. Click Copy command and run it from a machine that can reach that address (or adjust it to an address reachable from the agent host)."
      }
    ],
    "relatedSlugs": [
      "guided-launch-wizard-and-onboarding",
      "register-and-manage-agents",
      "agent-detail-and-token-safety",
      "live-fleet-monitoring",
      "install-fmc-cli-and-login"
    ]
  },
  {
    "slug": "open-source-docs-center",
    "category": "Getting started",
    "title": "Find help fast in the built-in Docs section",
    "audience": "beginner",
    "summary": "Find help fast in Mission Control's Docs section (/docs): search the illustrated how-to guides hub, jump to the reference manual topics, and open guide pages.",
    "keywords": [
      "docs",
      "/docs",
      "how-to guides",
      "guides hub",
      "search guides",
      "reference manual",
      "/docs/reference",
      "on this page",
      "MCP access help",
      "integrations reference",
      "security limitations",
      "open reference manual"
    ],
    "readingMinutes": 6,
    "prerequisites": [
      "Mission Control running locally (default web panel http://localhost:3100) and a signed-in session to open the sidebar Docs item."
    ],
    "routesCovered": [
      "/docs",
      "/docs/reference",
      "/settings/mcp"
    ],
    "steps": [
      {
        "title": "Open Docs at /docs and see how guides and the reference manual fit together",
        "body": "Open the Docs section by scrolling the left sidebar to the \"System\" group and clicking \"Docs\" (highlighted in this capture), or by visiting /docs directly on your panel address. The Docs area has two parts that work together: the landing page at /docs is the illustrated how-to guides hub, headed \"Learn Mission Control one step at a time\", and the reference manual lives at /docs/reference (one click away via the \"Reference manual\" button on /docs, or \"Open reference manual\" inside any guide). From the /docs header you also get shortcut buttons: \"First-time setup →\" (to /setup), \"Install with Docker Compose\" and \"Set up the FlightPlan Assistant\" (straight to two popular guides). The screenshot here shows the reference manual view (titled \"FlightPlan Mission Control guide\") with its three pill links \"Configure integrations\", \"MCP settings\" and \"Enroll an agent\" — the three places most setup questions end up.",
        "image": "/guides/open-source-docs-center/step-1.webp",
        "imageAlt": "Full Docs section screenshot showing sidebar Docs selected and reference manual heading with three pill links",
        "caption": "Docs in the left sidebar under System, with the reference manual header and its three shortcut pills.",
        "callouts": [
          "1: Docs sits in the System section of the left sidebar.",
          "2: On the reference view, three pills link straight to integrations, MCP settings and agent enrollment."
        ],
        "expectedResult": "You should be able to open /docs for guides or click Reference manual to reach /docs/reference."
      },
      {
        "title": "Search and filter the illustrated guides hub on /docs",
        "body": "On /docs, below the intro heading, the guides library asks \"What do you want to do?\" in its search box. Type plain words such as token, approvals or Docker — the search matches guide titles, keywords, summaries, step text and common questions, ranked by relevance. Under Popular you can one-click ready searches like \"Docker Compose install\", \"agent token\", \"Kanban board\", \"approvals\", \"MCP\" or \"quickstart\". Narrow results further with category pills (starting with All plus every guide category) and level buttons: All levels, Beginner or Intermediate. A counter shows \"Showing X of Y guides\". Each card displays its category badge, reading minutes, title, summary, how many illustrated steps it contains and \"Read guide →\". If nothing matches, click \"Clear filters\" to reset everything. You can even share a filtered URL using ?category= or ?q= parameters. This card summarizes those exact controls from the hub source because the pre-captured screenshots predate the hub page.",
        "image": "/guides/open-source-docs-center/step-2.webp",
        "imageAlt": "Reference card listing exact search label, filters, buttons and result card fields on the /docs guides hub",
        "caption": "Exact search, filter and card labels on the /docs guides hub, taken from the page and component source.",
        "callouts": [],
        "expectedResult": "You should find the What do you want to do? search box, category pills and guide cards with Read guide → on /docs."
      },
      {
        "title": "Open the reference manual and use On this page",
        "body": "When you want exact field names, ports or commands rather than a step-by-step story, click \"Reference manual\" on /docs to open /docs/reference. At the top, a sticky \"On this page\" list (on wide screens — on narrow screens it scrolls horizontally) jumps to seven sections: Getting started, Local vs connected, Integrations, Agents & enrollment, MCP access, Security & limitations and Further reading. Getting started opens with a Terminal block under \"Start the stack\" (shown here) running cp .env.example .env and docker compose up --build and opening http://localhost:3100. It explains the split between the Next.js panel on port 3100 and the FastAPI service on port 4100, mentions the /api/health health check and gives make dev as the non-Docker alternative.",
        "image": "/guides/open-source-docs-center/step-3.webp",
        "imageAlt": "Reference manual crop with On this page navigation and Getting started Start the stack terminal block",
        "caption": "The reference manual at /docs/reference: On this page links and the Start the stack command block.",
        "callouts": [
          "1: Start the stack is the first numbered step in Getting started.",
          "2: Terminal block with the .env copy and docker compose up commands."
        ],
        "expectedResult": "You should see the seven On this page links on /docs/reference and the Getting started Terminal block."
      },
      {
        "title": "Use Getting started steps 2–5 and the Modes, Integrations and Agents sections",
        "body": "The next crop of /docs/reference shows Getting started steps 2 to 5: create the first admin at /setup and later sign in at /login (setup closes once a user exists); create a project and enroll an agent under Projects and Agents (agent tokens are shown only once); optionally configure integrations under Settings → Integrations with Save and a bounded Test connection check; and optionally connect assistants over MCP. Further down, the Local vs connected section compares local-only defaults (SQLite, local models, local files) with optional FlightPlan features and notes switching is non-destructive. Integrations lists five optional connectors in a table and explains write-only secrets (leave blank to keep a saved secret, or Clear to remove it). Agents & enrollment explains fmc_ token prefixes, online versus stale heartbeats, and the fmc init, fmc login, fmc agent enroll and fmc agent run commands.",
        "image": "/guides/open-source-docs-center/step-4.webp",
        "imageAlt": "Reference manual crop showing Getting started steps 2 to 5 with inline /setup and /login paths",
        "caption": "Getting started steps 2 to 4 on /docs/reference, with links to /setup, /login, Projects and Agents.",
        "callouts": [],
        "expectedResult": "You should see numbered setup steps on /docs/reference and find the further reference sections by scrolling."
      },
      {
        "title": "Deep-link to MCP, Security and Further reading — or use in-page Docs links",
        "body": "Every reference section has an anchor URL you can bookmark or paste to a teammate: /docs/reference#mcp for MCP access (POST /api/mc/mcp with a bearer token and the fmc mcp serve stdio proxy), /docs/reference#security for Security & limitations (fmc_token browser storage, HTTPS reverse-proxy advice and the warning \"Do not expose the API port publicly\"), and /docs/reference#links for Further reading (eight in-panel screens plus repository docs such as README, Architecture and Agent runtime — set NEXT_PUBLIC_REPO_URL to make those repository cards clickable links). Other anchors include #modes, #integrations and #agents. You do not have to start at /docs: feature pages link back to help too. On the MCP access page (/settings/mcp) shown here, a \"Docs\" link sits right in the header (with a \"Read the docs\" link further down the page) and takes you to the Docs section.",
        "image": "/guides/open-source-docs-center/step-5.webp",
        "imageAlt": "MCP access settings page header showing the Docs link and Refresh button beside the heading",
        "caption": "Feature pages link back to Docs — here the Docs link in the header of the MCP access settings page.",
        "callouts": [],
        "expectedResult": "You should be able to open /docs/reference#mcp or #security directly and spot the Docs link on MCP settings."
      },
      {
        "title": "Open and read an illustrated guide page (/docs/guides/<slug>)",
        "body": "Clicking \"Read guide →\" on a card at /docs opens that guide at a link shaped like /docs/guides/<slug>, where <slug> is the guide's short hyphenated name — for example a link such as /docs/guides/first-run-setup-create-admin or /docs/guides/connect-an-agent-wizard. (Those guide URLs are described here as the <slug> pattern; the dynamic route pattern itself is noted in extra_routes rather than routesCovered.) On a guide page, a breadcrumb leads back to \"How-to guides\" or the filtered category, a header shows reading time, level, step count and a \"Before you start\" box, and each step pairs a screenshot with captions, bullet callouts and an \"Expected result:\" box. Click any screenshot to enlarge it — use ← Prev / Next → or your keyboard Left and Right arrow keys to flip through and Close or Escape to exit. At the bottom, \"Common questions\" accordions and \"Related guides\" cards keep you moving, with Previous/Next guide links and \"Open reference manual\" in the footer. This card lists those exact labels from the guide page source.",
        "image": "/guides/open-source-docs-center/step-6.webp",
        "imageAlt": "Reference card listing exact headings and buttons shown on a how-to guide detail page",
        "caption": "Exact labels and navigation controls found on every /docs/guides/<slug> illustrated guide page.",
        "callouts": [],
        "expectedResult": "You should recognize the breadcrumb, Before you start box, Expected result boxes and Prev/Next controls on a guide page."
      }
    ],
    "faq": [
      {
        "q": "What is the difference between /docs and /docs/reference?",
        "a": "/docs opens the illustrated how-to guides library with search and filters plus quick links like Reference manual and Install with Docker Compose. /docs/reference is the technical reference article with the seven On this page topics (Getting started, modes, integrations, agents, MCP, security and further reading)."
      },
      {
        "q": "How do I share a link to one specific help topic or filtered guide list?",
        "a": "For reference topics use an anchor on /docs/reference, such as /docs/reference#security or /docs/reference#mcp. For the guides library, /docs accepts ?category= and ?q= query parameters, so a URL like /docs?q=token reopens with that search applied."
      },
      {
        "q": "Can I view screenshots in a guide larger?",
        "a": "Yes. Click any screenshot on a guide page to open the full-size preview. Step through images with the ← Prev and Next → buttons or your Left and Right arrow keys, and close the viewer with Close or the Escape key."
      }
    ],
    "relatedSlugs": [
      "first-run-setup-create-admin",
      "mission-control-overview-tour",
      "guided-launch-wizard-and-onboarding",
      "connect-an-agent-wizard",
      "mcp-server-access-and-tokens"
    ]
  },
  {
    "slug": "configure-projects-and-repos",
    "category": "Projects & tasks",
    "title": "Create your first project and link a repository",
    "audience": "beginner",
    "summary": "Create a Mission Control project on /projects, set its goal and agents, open it afterwards, and connect a Git repository binding on /git.",
    "keywords": [
      "projects",
      "new project",
      "create project",
      "link repository",
      "git binding",
      "Connect repository",
      "repository URL",
      "project slug",
      "assign agents",
      "project goal",
      "Save binding",
      "project card"
    ],
    "readingMinutes": 6,
    "prerequisites": [
      "A self-hosted Mission Control installation you can sign in to.",
      "An admin account if you want to create or edit Git repository bindings."
    ],
    "routesCovered": [
      "/projects",
      "/projects/[id]",
      "/git"
    ],
    "steps": [
      {
        "title": "Open Projects and start a new project",
        "body": "In the left sidebar, open Projects (you can also go straight to /projects). This page groups tasks, chat and approvals around one mission. Click the blue New project button in the top-right corner to open the creation dialog. When you come back later, use Refresh to reload the list, or type in Search projects and pick a status in the All statuses dropdown to find an existing project.",
        "image": "/guides/configure-projects-and-repos/step-1.webp",
        "imageAlt": "Projects page header with New project button, search and status filters, and three project cards.",
        "caption": "The Projects list on /projects, with the New project button in the upper right.",
        "callouts": [],
        "expectedResult": "You should see the New project dialog open over the Projects page, with the Name field ready to type in."
      },
      {
        "title": "Name the project and describe its goal",
        "body": "In the New project dialog, fill in Name (required, up to 120 characters) with a clear mission name. Slug is optional: leave it blank and Mission Control generates one, or type your own using lowercase letters, numbers and single hyphens, such as apollo-launch. Use Description to write a short, plain-language goal so teammates and agents understand what this project is for. If you change your mind before saving, click Cancel or the close X.",
        "image": "/guides/configure-projects-and-repos/step-2.webp",
        "imageAlt": "New project dialog showing Name filled with Apollo launch, Slug, and the Description field.",
        "caption": "Name is required; Slug and Description are optional fields in the New project dialog.",
        "callouts": [],
        "expectedResult": "You should see your project name in the Name field and your goal written in the Description box."
      },
      {
        "title": "Choose a status and assign agents",
        "body": "Scroll down inside the dialog to Status and Assigned agents. Status defaults to active, and you can also pick paused or archived. Under Assigned agents, tick the checkboxes next to the agents that should work on this project. A Never Connected badge simply means that agent has not checked in yet. You can leave every box unticked and add agents later — a project works fine with no agents assigned at first.",
        "image": "/guides/configure-projects-and-repos/step-3.webp",
        "imageAlt": "Middle of New project dialog with Status set to Active and Assigned agents checkboxes.",
        "caption": "Status defaults to active, and Assigned agents lets you pick agents right away.",
        "callouts": [],
        "expectedResult": "You should see Status set to active and a checkmark on each agent you selected."
      },
      {
        "title": "Save with Create project",
        "body": "Click the blue Create project button at the bottom right of the dialog. Mission Control saves the project and closes the dialog. If the name is blank or the server rejects the request, an error message appears inside the dialog and it stays open so you can fix the problem and try again. Once saving succeeds, your new card appears in the Projects grid with an Active badge and its slug shown beneath the name.",
        "image": "/guides/configure-projects-and-repos/step-4.webp",
        "imageAlt": "Bottom of the New project dialog showing remaining agent options and Cancel and Create project buttons.",
        "caption": "The dialog footer with Cancel and the blue Create project button.",
        "callouts": [],
        "expectedResult": "You should see the dialog close and a new project card appear on the /projects grid."
      },
      {
        "title": "Open your project afterwards",
        "body": "Back on /projects, click the project name on its card (it has a small arrow icon next to it). That opens the project workspace at /projects/<id>, where you can read the description, status badge, slug and agent-assignment summary under the title. (Our screenshot shows a sample project called Website Launch 2027 — on your screen, click the card you just created.) From here use New task to add work, Model policy to choose models, or Edit to update the project and its agents.",
        "image": "/guides/configure-projects-and-repos/step-5.webp",
        "imageAlt": "Opened project workspace header for Website Launch 2027 with Model policy, Edit and New task buttons.",
        "caption": "Clicking a project card name opens its workspace page at /projects/<id>.",
        "callouts": [],
        "expectedResult": "You should see the project's own page at /projects/<id> with its name as the main heading and a Tasks section below."
      },
      {
        "title": "Open Git to link a repository",
        "body": "Creating a project does not automatically attach a Git repository. To link one, open Git in the left sidebar or go to /git. Every project gets its own card on this page. An unlinked project shows a Not configured badge, explains that agents receive a 404 until a binding is configured, and offers a Connect repository button. Only an admin can connect or edit bindings; other roles see an info banner noting that an admin can connect a repository.",
        "image": "/guides/configure-projects-and-repos/step-6.webp",
        "imageAlt": "Git page showing three project cards marked Not configured, each with a Connect repository button.",
        "caption": "On /git, each unlinked project card offers Connect repository to an admin user.",
        "callouts": [],
        "expectedResult": "You should see a repository card for your new project with the Connect repository button."
      },
      {
        "title": "Save the repository binding safely",
        "body": "Click Connect repository on your project's card to open its binding dialog. Paste the remote address into Repository URL, such as https://example.com/org/repo.git or an SSH address like git@example.com:org/repo.git. Repository name is derived from the URL basename automatically when left blank, and Default branch starts as main, so adjust it only if your repository uses a different default. Never enter a password or access token in the URL — Mission Control checks for embedded credentials and rejects them. Click Save binding to store the link.",
        "image": "/guides/configure-projects-and-repos/step-7.webp",
        "imageAlt": "Reference card summarizing the Connect repository fields, example URL and Save binding result.",
        "caption": "Reference summary of the Connect repository dialog fields and the result of clicking Save binding.",
        "callouts": [],
        "expectedResult": "You should see a success notice saying Repository binding saved and the project card badge change to Configured."
      }
    ],
    "faq": [
      {
        "q": "Do I have to assign agents or link a repository right away?",
        "a": "No. You can create a project with just a Name. Agents can be assigned later from Edit, and Git repository bindings are added separately on the /git page whenever you are ready."
      },
      {
        "q": "Can I edit the project name, slug or status later?",
        "a": "Yes. On /projects click the pencil icon on a card, or click Edit inside the project page. Update the fields in the dialog and click Save changes to apply them."
      },
      {
        "q": "Why don't I see the Connect repository button on /git?",
        "a": "Connecting, editing or removing a repository binding requires an admin account. Non-admin users can view reported branch and commit state once a binding exists. When linking, use only a clean repository URL without a password or token."
      }
    ],
    "relatedSlugs": [
      "project-detail-workspace",
      "kanban-board-drag-and-statuses",
      "sandboxed-git-page",
      "git-workflows-pr-automation"
    ]
  },
  {
    "slug": "project-detail-workspace",
    "category": "Projects & tasks",
    "title": "Work inside a project: overview, tasks and roster",
    "audience": "beginner",
    "summary": "A practical tour of the project workspace at /projects/[id]: header actions, status and roster summary, task filters, inline updates, project chat and the Edit dialog.",
    "keywords": [
      "project workspace",
      "project detail",
      "project tasks",
      "project roster",
      "assigned agents",
      "project chat",
      "inline status",
      "new task",
      "model policy",
      "project overview",
      "filter tasks",
      "edit project"
    ],
    "readingMinutes": 5,
    "prerequisites": [
      "At least one project already created on the /projects page."
    ],
    "routesCovered": [
      "/projects/[id]",
      "/projects",
      "/tasks/[id]",
      "/projects/[id]/models"
    ],
    "steps": [
      {
        "title": "Read the header, status and roster summary",
        "body": "Open a project from /projects by clicking its name, or go straight to /projects/<id>. At the top you see an All projects back link, the project title and its description. On the right are five actions: Model policy (which models this project uses), Refresh, Edit, Delete and the blue New task button. Just below the title is a summary strip with the status badge (such as Active), the project slug, creation and update times, and the project roster: either No agents assigned or the number and names of the assigned agents.",
        "image": "/guides/project-detail-workspace/step-1.webp",
        "imageAlt": "Project workspace header with Model policy, Refresh, Edit, Delete and New task buttons and status metadata.",
        "caption": "The top of the project page shows actions plus status and roster metadata.",
        "callouts": [],
        "expectedResult": "You should see the project's name as the page heading and its status badge and agent summary below the title."
      },
      {
        "title": "Filter and read the Tasks card",
        "body": "The Tasks card on the left lists every task in this project, with the total count next to the heading. Use the pill buttons — All, Queued, In Progress, Review, Blocked, Done, Failed and Cancelled — to show only tasks with that status. Each pill shows its live count. On a wide screen, tasks appear in a table with Task, Status and Assignee columns. You can change a task's Status or Assignee right inside its row dropdown, and the change saves immediately without opening a dialog.",
        "image": "/guides/project-detail-workspace/step-2.webp",
        "imageAlt": "Tasks card with status filter pills, task rows and status/assignee columns beside Project chat.",
        "caption": "Status filter pills and the task table sit on the left, next to Project chat.",
        "callouts": [],
        "expectedResult": "You should see only tasks matching the selected status pill, with the active pill highlighted."
      },
      {
        "title": "Search tasks or open a task's details",
        "body": "Use the search box at the bottom of the Tasks card (Search tasks in this project) to filter by title or description; if no rows match, a Clear filters button resets both search and status. To inspect one task, click its title or the icon button with the hover label Open task & chat. A dialog titled with the task name opens right on this page: edit Title, Description, Result, Status or Assignee and click Save changes, or click Open full task page in the top corner to visit /tasks/<id> for the full timeline and comment thread.",
        "image": "/guides/project-detail-workspace/step-3.webp",
        "imageAlt": "Lower task rows above the Search tasks in this project input and the Project chat composer.",
        "caption": "The lower task rows, project task search box and the bottom of Project chat.",
        "callouts": [],
        "expectedResult": "You should see the task detail dialog open with its current title, status badge and an editable Details form."
      },
      {
        "title": "Talk with the team in Project chat",
        "body": "On the right side of the workspace is the Project chat card, described as a shared channel with every agent on this project. Type into the Message the project… box and click Send to post context, ask for a status update or coordinate the group rather than a single task. The card refreshes messages every 5 seconds while your browser tab is visible, and you can click the small circular refresh icon in its header to check for new replies immediately.",
        "image": "/guides/project-detail-workspace/step-4.webp",
        "imageAlt": "Project chat card showing the empty state, message input box and blue Send button.",
        "caption": "Project chat is a shared conversation for everyone working on the project.",
        "callouts": [],
        "expectedResult": "You should see your message appear in the Project chat list after clicking Send."
      },
      {
        "title": "Create a task from inside the project",
        "body": "Click either New task button (in the top page header or in the Tasks card header) to open the New task dialog. Type a Title (required), add a Description with context or acceptance criteria, and optionally pick an Assignee or leave it Unassigned. Status starts as queued by default, and you can pick another starting status before saving. Click Create task to add it to the project — the dialog closes and the new row appears in the Tasks card (make sure your status filter or search is not hiding it).",
        "image": "/guides/project-detail-workspace/step-5.webp",
        "imageAlt": "Reference card showing the fields and defaults of the project page New task dialog.",
        "caption": "Reference summary of the New task dialog fields available on a project page.",
        "callouts": [],
        "expectedResult": "You should see the dialog close and your new task appear in the project's task list."
      },
      {
        "title": "Manage the roster and project settings with Edit",
        "body": "To add or remove agents on the project roster, click Edit in the page header. This opens the same project form as Edit project. Along with Name, Slug and Description at the top, it shows the Status dropdown (active, paused or archived) and the Assigned agents section. Tick an agent's checkbox to add them to the roster or untick to remove them, then click Save changes at the bottom. The agent summary strip below the page title updates to match. Be careful with Delete nearby: deleting a project permanently removes it, its tasks and their messages.",
        "image": "/guides/project-detail-workspace/step-6.webp",
        "imageAlt": "Status dropdown set to active and Assigned agents checkboxes inside the project form.",
        "caption": "The Status and Assigned agents controls shared by the New project and Edit project dialogs.",
        "callouts": [],
        "expectedResult": "You should see the updated roster names (or No agents assigned) in the summary strip under the project title."
      }
    ],
    "faq": [
      {
        "q": "Is there a separate Members or Roster tab on the project page?",
        "a": "No separate tab. The roster appears as a text summary in the metadata strip right under the project title, and you manage membership with the Edit button under Assigned agents."
      },
      {
        "q": "What is the difference between Project chat and task messages?",
        "a": "Project chat is a shared thread for the whole project and every agent on it. Task messages belong to one task and appear inside that task's detail dialog on /tasks/<id> (or its Task messages section in the in-page dialog)."
      },
      {
        "q": "Can I delete a task from the project page?",
        "a": "Only once it has reached a terminal status such as done, failed or cancelled. While a task is still open, Mission Control shows the hint Cancel open tasks before deleting them. Deleting a project itself permanently deletes all of its tasks and their messages."
      },
      {
        "q": "Why did my new task not show up after I clicked Create task?",
        "a": "Check the status filter pills and the Search tasks in this project box. If a specific status pill is selected or an old search term is still entered, click All or Clear filters to show every task."
      }
    ],
    "relatedSlugs": [
      "configure-projects-and-repos",
      "task-detail-page-and-comments",
      "projects-model-policy",
      "kanban-board-drag-and-statuses"
    ]
  },
  {
    "slug": "kanban-board-drag-and-statuses",
    "category": "Projects & tasks",
    "title": "Use the Kanban task board with 7 status columns",
    "audience": "beginner",
    "summary": "Learn the 7 columns on the /board Kanban task board, drag-and-drop and Move buttons, priority chips, filters, List view and creating tasks.",
    "keywords": [
      "kanban",
      "task board",
      "board columns",
      "drag and drop",
      "move task",
      "priority chips",
      "queued",
      "in_progress",
      "in review",
      "blocked tasks",
      "board filters",
      "list view",
      "auto-dispatch",
      "new task"
    ],
    "readingMinutes": 6,
    "prerequisites": [
      "At least one project exists, since tasks belong to projects."
    ],
    "routesCovered": [
      "/board",
      "/tasks/[id]",
      "/projects/[id]",
      "/reviews"
    ],
    "steps": [
      {
        "title": "Open Task board and learn the 7 columns",
        "body": "Open Task board in the left sidebar (route /board). At the top right you can switch between the Board and List layouts, run Auto-dispatch, click Refresh, or create a New task. The Kanban board has seven columns in this order: Queued (queued), In progress (in_progress), Review (review), Blocked (blocked), Done (done), Failed (failed) and Cancelled (cancelled). Each column header has a colored dot, a title and a count badge. Most screens show the first four columns at once — scroll the board sideways to the right to reach Done, Failed and Cancelled.",
        "image": "/guides/kanban-board-drag-and-statuses/step-1.webp",
        "imageAlt": "Task board header with Board/List toggle, filters and the Queued, In progress, Review and Blocked column headers.",
        "caption": "The top of /board in Board view, with the first four of the seven column headers visible.",
        "callouts": [],
        "expectedResult": "You should see the Task board heading, the filter row and the first four status columns with count badges."
      },
      {
        "title": "Read task cards and priority chips",
        "body": "Each card shows a short 8-character task ID chip and a colored priority chip: Urgent (red), High (amber), Normal (blue) or Low (slate). Cards in the Review column also get an amber Needs review chip and a Review link that jumps to the Reviews page. Clicking the bold task title opens the full task page at /tasks/<id>, while the blue project-name pill opens that project's page. Near the bottom of the card you see who it is assigned to — initials and a name, or a dashed question-mark circle with Unassigned — plus when it was last updated.",
        "image": "/guides/kanban-board-drag-and-statuses/step-2.webp",
        "imageAlt": "Task cards in Queued, In progress, Review and Blocked columns with priority chips and assignees.",
        "caption": "Sample cards across the first four columns, including a Review card with a Needs review badge.",
        "callouts": [],
        "expectedResult": "You should see priority chips and project labels on each card, and a Needs review chip on cards in the Review column."
      },
      {
        "title": "Drag cards to change their status",
        "body": "To move work with a mouse, click and hold a card (the small vertical grip icon at its top-right marks the drag handle) and drag it over the column you want. This screenshot shows the lower card rows and the open column space below them where a card can be dropped. While you drag, the target column lights up with a colored outline ring, and empty columns switch their hint from Drop tasks here to Drop to move to <Column>. Release the mouse button to drop. Mission Control updates the card on screen immediately and saves the new status to the server; if the server rejects the change, the card automatically moves back to its old column and a red error banner explains what happened.",
        "image": "/guides/kanban-board-drag-and-statuses/step-3.webp",
        "imageAlt": "Lower task cards in Queued and In progress with open empty board column space below them.",
        "caption": "Lower board cards and the open column space below them that accepts dropped cards.",
        "callouts": [],
        "expectedResult": "You should see the dropped card land in the new column, and that column's count badge increase by one."
      },
      {
        "title": "Use the left/right Move buttons or List view",
        "body": "If dragging is awkward, every card has a Move control with left and right chevron buttons at its bottom. Clicking a chevron moves the task exactly one column left or right in the seven-column order. At the ends of the board, the button is greyed out — hovering shows Already first column on Queued or Already last column on Cancelled. You can also click List in the top-right Board/List toggle: tasks appear as compact rows showing a status badge and the same left/right move buttons on the right, which is handy for spotting Done, Failed or Cancelled items without scrolling sideways.",
        "image": "/guides/kanban-board-drag-and-statuses/step-4.webp",
        "imageAlt": "Task board switched to List view with rows showing priority chips, status badges and move buttons.",
        "caption": "List view shows every matching task in one vertical list with its status badge and move arrows.",
        "callouts": [],
        "expectedResult": "You should see the card or row move to the adjacent status column and its status badge or column update."
      },
      {
        "title": "Filter and search the board",
        "body": "The filter bar sits between the page header and the board, and applies to both Board and List views. Type in Search title or description… to find matching words in either field (case does not matter). Use Project to show All projects or one specific project — the choice is also saved in the page URL as project_id, so refreshing keeps your filter. Use Assignee to pick All agents, Unassigned (only tasks with nobody assigned) or a named agent. Use Priority to narrow by Urgent, High, Normal or Low. Filters combine, and the right-hand counter shows how many of your tasks match.",
        "image": "/guides/kanban-board-drag-and-statuses/step-5.webp",
        "imageAlt": "Board filter bar with search input, Project, Assignee and Priority dropdowns and task count text.",
        "caption": "Search plus Project, Assignee and Priority filters; the counter shows 14 of 14 tasks here.",
        "callouts": [],
        "expectedResult": "You should see non-matching cards or rows disappear and the counter drop to match the filtered total."
      },
      {
        "title": "Create a task that lands in Queued",
        "body": "Click the blue New task button at the top right to open the Create task dialog. Choose a Project (if you already filtered the board to one project, it is preselected) and type a Task title — both are required. Add an optional Description, pick an Assignee if you want one (only agents joined to that project appear in this dropdown), and set Priority to Low, Normal, High or Urgent (Normal is the default). Click Create task and the new card is placed in the Queued column, no matter which priority you chose. You can drag it to another column from there.",
        "image": "/guides/kanban-board-drag-and-statuses/step-6.webp",
        "imageAlt": "Create task modal over the board with Project, Task title, Description, Assignee and Priority fields.",
        "caption": "The Create task dialog lets you pick project, title, assignee and priority before placing the card in Queued.",
        "callouts": [],
        "expectedResult": "You should see the dialog close and your new card appear inside the Queued column."
      }
    ],
    "faq": [
      {
        "q": "Why do I only see four columns on my screen?",
        "a": "The board keeps all seven columns side by side in a horizontal strip. Queued, In progress, Review and Blocked fit on most screens, and Done, Failed and Cancelled sit off to the right. Scroll the board area horizontally, or click List to see every status in one vertical list."
      },
      {
        "q": "Why is there no trash icon on some task cards?",
        "a": "Mission Control only offers task deletion on terminal tasks (done, failed or cancelled). Open tasks must first be moved to Cancelled. Deleting permanently removes the task and its task messages after a confirmation prompt."
      },
      {
        "q": "What does the Auto-dispatch button do?",
        "a": "It asks the server to automatically assign queued tasks to available workers, then refreshes the board. Your account needs permission for dispatching; otherwise an error banner explains that auto-dispatch is not permitted or temporarily unavailable."
      },
      {
        "q": "Does moving a card by dragging also notify the assignee?",
        "a": "Moving a card updates the task status in Mission Control and syncs it back to board views. For instructions or context for the agent, open the card's task page and post a comment."
      }
    ],
    "relatedSlugs": [
      "task-detail-page-and-comments",
      "task-queue-and-claiming",
      "project-detail-workspace",
      "reviews-completion-receipts",
      "approvals-human-in-the-loop"
    ]
  },
  {
    "slug": "task-detail-page-and-comments",
    "category": "Projects & tasks",
    "title": "Open a task, read details and follow its progress",
    "audience": "beginner",
    "summary": "Open /tasks/[id] from a board card, read status and details, change lifecycle status safely, follow the run event timeline and post comments.",
    "keywords": [
      "task detail",
      "task comments",
      "task status",
      "run event timeline",
      "post comment",
      "task progress",
      "assignee agent",
      "task result",
      "live sse",
      "deliverables",
      "task id",
      "change task status"
    ],
    "readingMinutes": 6,
    "prerequisites": [
      "At least one task on the board or inside a project."
    ],
    "routesCovered": [
      "/tasks/[id]",
      "/board",
      "/projects/[id]",
      "/artifacts",
      "/approvals"
    ],
    "steps": [
      {
        "title": "Open a task from the board",
        "body": "On the Task board at /board, click the bold task title on any card to open its full page at /tasks/<id>. You can also click a task's title in a project page task table or in the board's List view. Before opening, note the priority chip on the card — Urgent, High, Normal or Low — and which status column the card sits in. Mission Control's task detail page lets you edit status, title, description, result and assignee, while priority is displayed on board cards and lists. If a link is stale or you do not have access, the page shows a Task not found card with a Back to board button.",
        "image": "/guides/task-detail-page-and-comments/step-1.webp",
        "imageAlt": "Board cards with clickable task title links and Urgent, Normal and High priority chips.",
        "caption": "Click a card's task title on the board to open /tasks/<id>; priority chips appear here on the card.",
        "callouts": [],
        "expectedResult": "You should land on a page whose main heading is the task title and whose URL contains /tasks/ followed by the task ID."
      },
      {
        "title": "Read the header, live status and metadata",
        "body": "At the very top left, Back to board returns you to /board. At the top right are the live connection badge (such as Live SSE), a Refresh button that reloads the task now, and a Deliverables link that opens the Artifacts page filtered to this task. Below the short task ID prefix (TASK · 87FD4428 in our example) is the task title, plus Created and Last updated times. The Status & workflow card shows a status badge for the current state (Queued here) and the explanation that status changes are pushed live to the board.",
        "image": "/guides/task-detail-page-and-comments/step-2.webp",
        "imageAlt": "Task header with Back to board link, Live SSE badge, Refresh and Deliverables buttons and Status & workflow card.",
        "caption": "The task title and header actions sit above the Status & workflow card.",
        "callouts": [],
        "expectedResult": "You should see the task title, its relative created/updated times and a Status & workflow card with the current status badge."
      },
      {
        "title": "Change task status safely",
        "body": "Inside Status & workflow are seven buttons covering the lifecycle: queued, in progress, review, blocked, done, failed and cancelled. The button matching the current status is highlighted and disabled so you cannot click it again. Click a different button to move the task immediately — Mission Control saves it, shows a Task status changed notice and updates the board live. If you pick the wrong one, simply click the previous status button to switch back. Below the buttons, metadata shows the full Task ID, a Project short-link to the owning project, the Assignee (clickable agent name or Unassigned), and Run consumption with token counts and cost.",
        "image": "/guides/task-detail-page-and-comments/step-3.webp",
        "imageAlt": "Seven task status buttons with Queued highlighted, plus Task ID, Project, Assignee and Run consumption metadata.",
        "caption": "Lifecycle status buttons with the current status selected, followed by task metadata.",
        "callouts": [],
        "expectedResult": "You should see the newly clicked status button become highlighted and the status badge in the card header update to match."
      },
      {
        "title": "Edit the brief, result or assignee",
        "body": "The Task details card on the left holds four fields: Title (required — it must not be empty), Description (the task brief and instructions), Result (an optional outcome summary to record when work finishes), and Assignee agent (choose a registered agent or Unassigned). After making changes, click Save changes to store them. If the form differs from the saved task, a Discard edits button appears beside it to revert your typing. While you are editing unsaved changes, automatic background refreshes do not overwrite the form.",
        "image": "/guides/task-detail-page-and-comments/step-4.webp",
        "imageAlt": "Task details form with Title, Description and Result fields beside the Run event timeline empty state.",
        "caption": "The editable Task details form on the left and the start of the Run event timeline on the right.",
        "callouts": [],
        "expectedResult": "You should see a Task details saved message and the Discard edits button disappear once your edits are stored."
      },
      {
        "title": "Follow the Run event timeline",
        "body": "On the right side of the page is the Run event timeline card, with an event count badge and a subtitle noting it updates live over SSE. As an agent works, its runtime publishes events such as started, progress, output, status, usage, error and completed here, listed newest first. Use the small pill tabs above the timeline — All, Progress, Status, Output, Usage, Error, Started and Completed — to narrow the list to one event type. When no events exist yet, an empty-state message explains that agent runtimes publish progress, output and usage there.",
        "image": "/guides/task-detail-page-and-comments/step-5.webp",
        "imageAlt": "Full task detail page showing the Status & workflow card, Task details form and Run event timeline filter tabs.",
        "caption": "The full task page layout, with the Run event timeline and its filter tabs on the right.",
        "callouts": [],
        "expectedResult": "You should see the chosen event-type pill highlighted and the timeline filtered to events of that type (or its empty-state message)."
      },
      {
        "title": "Read and post comments",
        "body": "Below the timeline is Comments & messages, the conversation thread attached to this task (its screenshot sits below the fold, summarized in the reference card here). Agent messages show a bot icon and the agent's name, while comments from people show as Operator, each with a timestamp. Write in the Add comment box — for example extra context or a follow-up instruction — and click Post comment. The button stays disabled until the box has text. After posting you see a Comment posted notice, and new messages also arrive live over SSE with a 6-second polling backup. On the left, Linked approvals lists any approval requests tied to this task.",
        "image": "/guides/task-detail-page-and-comments/step-6.webp",
        "imageAlt": "Reference card describing the Comments & messages thread, Add comment field and Post comment button.",
        "caption": "Reference summary of the Comments & messages card and what happens when you click Post comment.",
        "callouts": [],
        "expectedResult": "You should see your comment appear in the thread under an Operator label and the comment box clear after posting."
      }
    ],
    "faq": [
      {
        "q": "Where is a task's priority on the detail page?",
        "a": "The task detail page itself does not have a priority field — priority chips (Urgent, High, Normal, Low) are shown on board cards and list rows, and can be filtered on the board. The detail page focuses on status, title, description, result, assignee, timeline and comments."
      },
      {
        "q": "Do I need to click Refresh to see new agent comments?",
        "a": "Usually not. The page opens a live SSE stream for run events, messages and task updates, and also polls in the background every 6 seconds while the browser tab is visible. You can click Refresh manually at any time."
      },
      {
        "q": "How do I safely stop a task instead of deleting it?",
        "a": "Click the cancelled button in Status & workflow. Deleting is only offered for terminal tasks (done, cancelled or failed) in the Danger zone card, and it permanently removes the task and its task messages."
      },
      {
        "q": "Why does the timeline say No run events recorded yet?",
        "a": "Run events appear once an agent runtime reports progress, output, status or usage against this task. A brand-new task that nobody has started yet normally has an empty timeline, even if people have already posted comments."
      }
    ],
    "relatedSlugs": [
      "kanban-board-drag-and-statuses",
      "project-detail-workspace",
      "artifacts-deliverables-browser",
      "approvals-human-in-the-loop",
      "reviews-completion-receipts"
    ]
  },
  {
    "slug": "projects-model-policy",
    "category": "Projects & tasks",
    "title": "Choose which model a project uses",
    "audience": "beginner",
    "summary": "Set a per-project model default and role overrides at /projects/[id]/models, link provider credential profiles, and check the Effective model preview.",
    "keywords": [
      "project model policy",
      "project model",
      "model override",
      "role overrides",
      "credential profile",
      "provider profiles",
      "default model",
      "default provider",
      "effective model preview",
      "reset to defaults",
      "worker model",
      "coordinator model"
    ],
    "readingMinutes": 6,
    "prerequisites": [
      "A project already created in Mission Control.",
      "A provider credential profile saved under Settings > Providers if you want the project to use its own API key."
    ],
    "routesCovered": [
      "/projects/[id]/models",
      "/projects/[id]",
      "/settings/providers"
    ],
    "steps": [
      {
        "title": "Open model policy from your project",
        "body": "Open your project page at /projects/<id> and click Model policy in the row of buttons at the top right (next to Refresh and Edit). You can also go straight to /projects/<id>/models in your browser. A per-project model policy is handy when one mission needs different models from the rest of your workspace — for example, a stronger coding model for build workers or a specific provider profile for a budget — without changing global instance defaults or affecting other projects.",
        "image": "/guides/projects-model-policy/step-1.webp",
        "imageAlt": "Project page header showing the Model policy button alongside Refresh, Edit, Delete and New task.",
        "caption": "Click Model policy in the project header to open its model settings.",
        "callouts": [],
        "expectedResult": "You should see the page Models · <project name> with a subtitle about setting project-wide model defaults and per-role overrides."
      },
      {
        "title": "Read the policy header and page links",
        "body": "At the top left, Back to <project name> returns to the project workspace. At the top right, Edit providers jumps to /settings/providers so you can add or rotate API keys. The two main buttons in the header are Reset to defaults and Save policy. Save policy stores both your project default and all role rows and then refreshes the resolution preview. Reset to defaults asks for confirmation first, then clears all project defaults and overrides so agents fall back to their own model or the instance default.",
        "image": "/guides/projects-model-policy/step-2.webp",
        "imageAlt": "Models policy header with Back link, Edit providers link, Reset to defaults and Save policy buttons.",
        "caption": "The Models policy page header with Reset to defaults and Save policy actions.",
        "callouts": [],
        "expectedResult": "You should see the Project default model card below the header with provider, model and credential fields."
      },
      {
        "title": "Set the Project default model",
        "body": "In the Project default model card you have three fields. Default provider takes a provider name such as openai, anthropic, kimi or openrouter (leave blank to inherit the agent/instance provider). Default model is the model ID sent to that provider (the field shows an example placeholder such as gpt-4o-mini). Credential profile is a dropdown where you can keep None (use provider default) or pick a named profile. This default applies to any role with no override, and it also fills in missing pieces of a partial role override — so setting only a role's model can still inherit the project provider and key.",
        "image": "/guides/projects-model-policy/step-3.webp",
        "imageAlt": "Complete Project default model card with Default provider, Default model and Credential profile labels and inputs.",
        "caption": "The full Project default model card showing all three labeled fields and helper text.",
        "callouts": [],
        "expectedResult": "You should see your chosen default provider and model id typed into the Project default model inputs."
      },
      {
        "title": "Override models per role or add custom roles",
        "body": "Below the default card, Role overrides starts with the standard roles coordinator, worker and reviewer (scroll down to reach reviewer). Each role row has four fields: Provider, Model, Base URL (for a custom proxy or local endpoint, or leave blank to use the profile/provider URL) and Credential profile (defaults to Inherit project profile). Leave a field blank to inherit the project default. For special agents, type a name such as researcher or qa_lead into Add custom role (1–40 letters, numbers, hyphens or underscores) and click Add role; custom rows get a custom role badge and a Remove button. Click Save policy or Save overrides — both save the whole policy.",
        "image": "/guides/projects-model-policy/step-4.webp",
        "imageAlt": "Coordinator and worker role override cards, each showing its name, standard role badge and four labeled fields.",
        "caption": "Coordinator and worker override rows, each with Provider, Model, Base URL and Credential profile fields.",
        "callouts": [],
        "expectedResult": "You should see a Project model policy saved success message after clicking Save policy or Save overrides."
      },
      {
        "title": "Connect provider profiles for project credentials",
        "body": "Click Edit providers (or open Provider keys at /settings/providers) to manage named BYOK credentials that your workspace and project policies can reference. Keys are stored locally in your Mission Control database, never returned by list APIs, and only the last 4 characters are shown after saving. Admins can use the Add provider credential profile card to choose a Provider (such as OpenAI, Anthropic, Kimi / Moonshot, OpenRouter, Local models or Custom OpenAI-compatible), enter a memorable Label and an API key / secret, optionally set a Default model and Base URL, and click Save profile. That profile label then appears in the Credential profile dropdowns on your model policy page. Members who are not admins can view saved profile labels but cannot add or rotate keys.",
        "image": "/guides/projects-model-policy/step-5.webp",
        "imageAlt": "Provider keys page header with local key storage notice and Add provider credential profile card.",
        "caption": "The Provider keys page is where the profiles referenced by Credential profile dropdowns are created.",
        "callouts": [],
        "expectedResult": "You should see your saved profile's label listed as an option in the project model policy Credential profile dropdown."
      },
      {
        "title": "Verify choices in the Effective model preview",
        "body": "Scroll to the bottom of the model policy page, below all role rows and the custom-role box, to find Effective model preview (it sits below the fold in our captures, so the reference card here summarizes its rules). It resolves each standard role live in this strict order: role override, then project default, then agent model, then instance default. Each role card shows the resolved provider / model pair and a colored badge naming the winning source (Role override, Project default, Agent model or Instance default, or No default configured if none is set). Click Refresh on that card to re-check after changes, and rest assured it never returns secret keys.",
        "image": "/guides/projects-model-policy/step-6.webp",
        "imageAlt": "Reference card showing the four-step model resolution order and Effective model preview source badges.",
        "caption": "Reference summary of how Effective model preview resolves each role and labels its source.",
        "callouts": [],
        "expectedResult": "You should see each role's resolved provider / model match the override or default you set, with the expected source badge underneath."
      }
    ],
    "faq": [
      {
        "q": "What happens if I only set a model on the worker role and leave its provider blank?",
        "a": "Mission Control fills partial role overrides from the project default: the worker keeps its model override while inheriting Default provider and Credential profile from the Project default model card."
      },
      {
        "q": "Why do I see Provider profiles are managed by admins or an empty Credential profile dropdown?",
        "a": "Listing full provider credential profiles can be restricted to admins. Non-admin members see saved profile labels on /settings/providers for reference, or may see the admin notice on the policy page. Ask an admin to create the profile you need."
      },
      {
        "q": "Does changing project model policy change other projects?",
        "a": "No. Policy is saved per project. Clicking Reset to defaults only clears this project's policy, letting its agents fall back to their own model or the instance default model."
      },
      {
        "q": "Why doesn't the Effective model preview change before I click Save policy?",
        "a": "The preview asks the server to resolve the saved policy, so edits in the input boxes take effect there only after you click Save policy (or Save overrides). After saving, Mission Control reloads the preview automatically, and you can click Refresh on the preview card to force another check."
      }
    ],
    "relatedSlugs": [
      "provider-profiles-byok",
      "models-settings-defaults",
      "project-detail-workspace",
      "configure-projects-and-repos"
    ]
  },
  {
    "slug": "task-queue-and-claiming",
    "category": "Agents & fleet",
    "title": "Task queue and atomic claims, explained",
    "audience": "beginner",
    "summary": "Learn how the Task queue page organizes unassigned work, how priority order picks the next task, and how atomic claims and leases stop two workers from grabbing the same job.",
    "keywords": [
      "task queue",
      "queue page",
      "atomic claim",
      "claim next task",
      "task priority",
      "unassigned tasks",
      "assign and start",
      "task lease",
      "lease ttl",
      "worker pool",
      "409 conflict",
      "leases page"
    ],
    "readingMinutes": 6,
    "prerequisites": [
      "You can sign in to Mission Control as an operator.",
      "At least one agent profile is registered, and you know its name.",
      "For command-line examples, you have an agent token with the tasks:read and tasks:write scopes."
    ],
    "routesCovered": [
      "/queue",
      "/board",
      "/leases",
      "/tasks/[id]"
    ],
    "steps": [
      {
        "title": "Open Task queue and read the four counters",
        "body": "Open Queue in the left sidebar (or visit /queue) to see Task queue. This page tracks ready work waiting for an owner and refreshes itself silently every 6 seconds, alongside a manual Refresh button. The four cards across the top give you a quick fleet snapshot: Ready unassigned counts queued tasks with no agent owner; Free agents shows how many agents are available, with a small hint line showing how many are online or stale; In progress adds up tasks currently being worked across agents; and Active leases counts exclusive task leases currently held (the card turns amber when that number is above zero). In this screenshot Ready unassigned is 0 and In progress is 3, meaning work is already assigned and underway. The Live leases link takes you to the Leases page when you want to inspect individual lease timers.",
        "image": "/guides/task-queue-and-claiming/step-1.webp",
        "imageAlt": "Task queue header with Live leases and Refresh buttons and four summary counters",
        "caption": "The Task queue header and its four summary cards, refreshed automatically every 6 seconds.",
        "callouts": [],
        "expectedResult": "You should see the Task queue heading, the Live leases and Refresh buttons, and the four summary cards with their current totals."
      },
      {
        "title": "Filter queued work and compare Assign with Assign & start",
        "body": "The Ready, unassigned tasks card holds the work list. Use Project filter to narrow to one project (All projects shows everything, and the page also accepts a project_id query parameter). Assignment filter defaults to Unassigned only, which hides tasks that already have an owner. Switch it to Assigned (still queued) to see tasks reserved for someone that have not started, or All queued tasks to see both groups together. When rows are present, each row shows a clickable task title, project name, an age badge such as \"just queued\" or \"15m old\", a Select agent… dropdown of enabled agents, and two buttons. Assign sets the assignee without starting the task, so it stays queued. Assign & start claims a lease for that agent and moves the task straight to in_progress. This screenshot shows the filter bar and the card description explaining that difference.",
        "image": "/guides/task-queue-and-claiming/step-2.webp",
        "imageAlt": "Ready unassigned tasks card with Project filter, Assignment filter and workload panel",
        "caption": "Project and Assignment filters above the ready-work list, next to Agent workloads.",
        "callouts": [],
        "expectedResult": "You should see the Ready, unassigned tasks card with Project filter set to All projects and Assignment filter set to Unassigned only."
      },
      {
        "title": "Understand an empty list and the workload table",
        "body": "Seeing No unassigned ready tasks does not mean your queue is broken or empty of work. Because the default Assignment filter is Unassigned only, tasks that already have an owner are hidden from the left list — here the counters showed 3 tasks in progress. If you filtered by a specific project or switched assignment modes and still see an empty list, click Clear filters to reset back to All projects and Unassigned only. At the bottom of the card, a small note names who is signed in and reminds you that every assignment and claim is written to the audit log. On the right, Agent workloads lists each agent with its Availability badge and three counts: Queued (tasks assigned to them still waiting), In prog. (tasks currently in progress), and Leases (active task leases they hold). Click an agent name to open its profile, or use Open full roster → to jump to the Worker roster page.",
        "image": "/guides/task-queue-and-claiming/step-3.webp",
        "imageAlt": "Empty unassigned tasks state, audit log note and per-agent workload rows",
        "caption": "The empty-state message on the left and per-agent workload rows on the right.",
        "callouts": [],
        "expectedResult": "You should see either your matching queued tasks or the No unassigned ready tasks empty state, plus workload counts on the right."
      },
      {
        "title": "How priority order decides what gets claimed next",
        "body": "Priority is stored on the task itself and appears as badges like Urgent, High and Normal on the Task board (shown here on cards in different columns). Queue rows show an age badge rather than a priority badge, but priority matters a great deal when workers pull tasks from the shared pool. When a worker calls the claim-next endpoint or uses the MCP claim_next_task tool, Mission Control ranks candidate tasks by priority first: urgent, then high, then normal, then low, with unknown priority values treated as normal. Ties within the same priority are broken by oldest creation time, then by task ID. Only tasks with status queued and no assignee in projects the agent belongs to are eligible, and tasks in paused projects are skipped. Operators can also use the Auto-dispatch button on the Task board, which asks the server to assign queued tasks to available workers.",
        "image": "/guides/task-queue-and-claiming/step-4.webp",
        "imageAlt": "Task board cards displaying Urgent, High and Normal priority badges with assignees",
        "caption": "Priority badges such as Urgent, High and Normal on Task board cards.",
        "callouts": [],
        "expectedResult": "You should see priority badges on task cards and understand that urgent tasks are pulled before high, normal and low ones."
      },
      {
        "title": "Pull the next shared task from a worker with claim-next",
        "body": "Custom pull-based workers claim from the shared unassigned pool by sending POST to /api/mc/tasks/claim-next with an agent bearer token that has the tasks:write scope. The body can be empty or carry a project_id to restrict the search to one project; omitting it (or sending null) searches all projects the agent belongs to. A successful response is HTTP 200 with the task now assigned to your agent and its status set to in_progress. When nothing is eligible, the API returns HTTP 404 with \"No eligible queued task available\" — workers should treat that as a normal idle signal, not a crash. Note how this differs from the bundled fmc-agent runtime, which polls for tasks already assigned to it rather than pulling unassigned work. For that bundled runtime, use Assign or Assign & start on the queue so it finds the task on its next poll.",
        "image": "/guides/task-queue-and-claiming/step-5.webp",
        "imageAlt": "Terminal card showing curl command for POST tasks claim-next with outcomes",
        "caption": "Example claim-next request using an agent token from the environment.",
        "callouts": [],
        "expectedResult": "You should see the claim-next curl example and be able to match a 200, 404 or 403 result to its meaning."
      },
      {
        "title": "Claim by task ID, renew the lease, and release cleanly",
        "body": "To claim one specific task instead of pulling whatever is next, send POST to /api/mc/tasks/{task_id}/claim. When an agent calls it, the server always claims for that agent identity; when a human operator calls it, an agent_id is required in the request body. Claiming a queued task creates an exclusive task lease and moves the task to in_progress (the default lease lifetime is 300 seconds, configurable from 15 to 86400). Atomic claims prevent double-grabbing: the server locks active lease rows and checks for unexpired leases, returning HTTP 409 \"Task is already leased by another agent\" if someone else holds it. An agent also gets a 409 if the task is assigned to a different agent, and finished or cancelled tasks cannot be claimed. Long jobs must renew their lease with POST /api/mc/leases/{lease_id}/heartbeat before the countdown expires. If a worker cannot finish, POST /api/mc/tasks/{task_id}/release hands an in-progress task back to queued while keeping its current assignee, so it reappears under Assigned (still queued) rather than Unassigned only.",
        "image": "/guides/task-queue-and-claiming/step-6.webp",
        "imageAlt": "Terminal card showing claim, lease heartbeat and release curl commands",
        "caption": "Claim, renew and release endpoints for one task lease.",
        "callouts": [],
        "expectedResult": "You should see the three curl examples for claiming a task, heartbeating a lease and releasing work."
      },
      {
        "title": "Track and clean up leases on the Leases page",
        "body": "Click Live leases at the top of Task queue (or open /leases) to inspect every lease in the fleet. The page is titled Leases and explains that lease timers count down locally every second while the list refreshes every 8 seconds. Use the Task leases and Resource leases tabs to separate task ownership from locks on shared resources (such as a device or port key, which you can create with Acquire resource lease). Status tabs — Active, All, Expired and Released — let you find leases that lapsed when an agent stopped heartbeating. The description in this screenshot states the key rule: reclaiming or releasing returns an in-progress task to the queue so another agent can pick it up. Reclaim is an operator force-release for stuck work. When a lease expires without renewal, the server's automatic lease sweep marks the lease expired and moves any still in_progress task back to queued while keeping its assignee so that agent can re-claim and retry.",
        "image": "/guides/task-queue-and-claiming/step-7.webp",
        "imageAlt": "Leases page header with Task leases and Resource leases tabs and status filters",
        "caption": "The Leases page with task/resource tabs, status filters and Acquire resource lease.",
        "callouts": [],
        "expectedResult": "You should see the Leases header, Task leases and Resource leases tabs, the Active status filter and the Acquire resource lease button."
      }
    ],
    "faq": [
      {
        "q": "What is the practical difference between Assign and Assign & start?",
        "a": "Assign only sets the task's owner and leaves its status as queued, which suits the bundled fmc-agent runtime that polls its assigned tasks. Assign & start claims an exclusive task lease immediately and changes the status to in_progress."
      },
      {
        "q": "Can two workers claim the same unassigned task at the exact same moment?",
        "a": "No. Pull-based claim-next uses a single conditional database update that only succeeds while the task is still queued and unassigned, and only one worker gets a changed row. Lease-based claim checks locked active leases and returns HTTP 409 to the loser."
      },
      {
        "q": "Why did my worker get 404 No eligible queued task available?",
        "a": "Either no tasks are currently queued and unassigned, the only candidates belong to projects the agent has not joined, those projects are paused, or tasks are assigned to specific owners. Pass project_id only for projects the agent belongs to, or assign work explicitly from Queue."
      },
      {
        "q": "What happens if a worker crashes while holding a task lease?",
        "a": "If it stops sending lease heartbeats, the lease expires when its TTL countdown reaches zero. The server's lease sweep then moves a still in_progress task back to queued while keeping its assignee. To give it to someone else, switch Assignment filter to Assigned (still queued), pick a new owner, and click Assign or Assign & start."
      }
    ],
    "relatedSlugs": [
      "leases-explained",
      "workers-and-agent-roster",
      "kanban-board-drag-and-statuses",
      "live-fleet-monitoring"
    ]
  },
  {
    "slug": "workers-and-agent-roster",
    "category": "Agents & fleet",
    "title": "Workers and the agent roster: who is available",
    "audience": "beginner",
    "summary": "Use the Worker roster page to check who is free, busy or offline, read per-worker task and lease counts, and decide whether to assign work directly or leave it in the shared queue.",
    "keywords": [
      "worker roster",
      "workers page",
      "agent availability",
      "free agents",
      "busy workers",
      "offline workers",
      "worker capacity",
      "agent roles",
      "assign specific worker",
      "shared queue",
      "worker search",
      "current tasks"
    ],
    "readingMinutes": 5,
    "prerequisites": [
      "You can sign in to Mission Control and view the FLEET section.",
      "At least one agent exists in your fleet (connect one first if the roster is empty)."
    ],
    "routesCovered": [
      "/workers",
      "/queue",
      "/leases",
      "/agents/[id]"
    ],
    "steps": [
      {
        "title": "Open Worker roster and use the availability tabs",
        "body": "Open Worker roster from the FLEET section (Roster in the sidebar, or /workers). The header explains that it shows who is free and who does what and that availability refreshes automatically every 8 seconds. Top-right you will find a manual Refresh button. Below it are five filter tabs with live counts in small pills: All shows every agent in your fleet, Free lists workers ready to pick up work, Busy lists workers with work in progress or active leases, Offline lists workers whose runtime is not currently checking in (including agents that have never connected), and Disabled lists workers turned off from receiving work. Clicking a tab filters the cards immediately. You can also link straight to a tab with the availability query parameter, such as /workers?availability=free, which preselects that tab when the page opens.",
        "image": "/guides/workers-and-agent-roster/step-1.webp",
        "imageAlt": "Worker roster header, Refresh button, All Free Busy Offline Disabled tabs and search box",
        "caption": "Worker roster header with availability tabs (All 4, Offline 4) and name/role search.",
        "callouts": [],
        "expectedResult": "You should see the Worker roster heading, the five availability tabs with count badges, the search box and the Refresh button."
      },
      {
        "title": "Search by name or role and read each worker card",
        "body": "Next to the tabs is a search box with placeholder Search name or role…. It matches partial text in the agent's name or its role label (for example typing researcher or docs), and it combines with whichever availability tab is selected. The small line below the grid reads Showing X of Y agents so you know how much of the fleet is visible. Each worker card displays a three-cell counter strip: In progress (tasks assigned to that worker with status in_progress), Queued (tasks assigned to that worker still waiting in queue), and Leases (active, unexpired task leases the worker holds). Under Current tasks, clicking a task title opens that task's detail page. At the bottom, Last seen shows relative time since the last authenticated heartbeat or API call, Chat opens a direct message thread with that worker, and View agent opens its full profile.",
        "image": "/guides/workers-and-agent-roster/step-2.webp",
        "imageAlt": "Worker cards showing In progress, Queued and Leases counts, Current tasks and Chat buttons",
        "caption": "Worker card details: workload counters, current tasks, Last seen, Chat and View agent.",
        "callouts": [],
        "expectedResult": "You should see In progress, Queued and Leases counters, task links under Current tasks, and Chat and View agent buttons."
      },
      {
        "title": "Decode Free, Busy, Offline and Disabled badges",
        "body": "In this full-page view the visible cards show Offline availability badges: three full cards are shown with footers reading Last seen never, and a fourth Offline card begins below them. On this page availability is computed in a specific order, so an Offline badge does not always mean a runtime crashed. If an agent's status is disabled, it is marked Disabled and cannot authenticate or take work. Otherwise, if its heartbeat status is offline or never_connected, it is placed in Offline availability — which is why a brand-new agent that has never authenticated shows Offline here and Last seen never below. If an agent is connected (or even stale, meaning its last heartbeat was 5 to 60 minutes ago) and has no in-progress tasks and zero active leases, it is Free. If it has any in-progress task or active lease, it is Busy. Because task board statuses do not reset when a process exits, an Offline worker can still show an In progress count from tasks left assigned to it.",
        "image": "/guides/workers-and-agent-roster/step-3.webp",
        "imageAlt": "Full Worker roster page with four Offline worker cards and their task counts",
        "caption": "The full Worker roster grid showing Offline badges, counters and Last seen values.",
        "callouts": [],
        "expectedResult": "You should see how Offline availability maps both never-connected and offline agents, and why offline cards can still list task counts."
      },
      {
        "title": "Check availability programmatically before dispatching",
        "body": "If your own script or coordinator wants to pick a worker automatically, read the same data the page uses from GET /api/mc/workers/availability. The request needs a bearer token with the tasks:read scope, and the JSON response wraps its array in items with a total count. Do not rely on availability alone when timing matters: check status (the underlying liveness value such as online, stale, offline, never_connected or disabled), last_seen_at or last_heartbeat_age_seconds (freshness of the last contact), and active_leases_count plus in_progress_tasks (current load). For example, a worker on the Free tab might still be stale if it stopped heartbeating between 5 and 60 minutes ago. For an API caller, treating only status = online plus availability = free as immediately assignable avoids handing urgent work to an agent whose runtime quietly stopped a few minutes ago.",
        "image": "/guides/workers-and-agent-roster/step-4.webp",
        "imageAlt": "Terminal card with curl command for workers availability endpoint and JSON field guide",
        "caption": "Example API call for /api/mc/workers/availability and its response fields.",
        "callouts": [],
        "expectedResult": "You should see the workers/availability curl command and the field guide covering status, availability and workload counts."
      },
      {
        "title": "Choose a specific worker versus the shared queue",
        "body": "Use a specific assignment when the task needs a particular skill, role or machine — for instance giving a mobile task to Forge Builder or docs to Scribe Docs — or when you run the bundled fmc-agent runtime, which polls for tasks already assigned to its agent identity. On the Task queue page (shown here with its Assignment filter and Agent workloads table), pick a worker in the row dropdown and click Assign to set the owner while keeping the task queued. Switch Assignment filter from Unassigned only to Assigned (still queued) to review work you have earmarked for a specific worker, which corresponds to that worker's Queued count on its roster card. Use the shared pool instead when several workers are interchangeable: leave the task unassigned so pull-based workers can claim it by priority via claim-next, or use Auto-dispatch on the Task board to distribute queued tasks to available workers.",
        "image": "/guides/workers-and-agent-roster/step-5.webp",
        "imageAlt": "Task queue Assignment filter next to Agent workloads table and Open full roster link",
        "caption": "Queue Assignment filter and workload table used to target specific workers.",
        "callouts": [],
        "expectedResult": "You should see how Assignment filter separates unassigned work from work already assigned to specific workers."
      },
      {
        "title": "Watch leases so busy capacity clears safely",
        "body": "A worker's Leases count matters just as much as its task counts: an online worker with zero in-progress tasks is still marked Busy on the Worker roster if it holds even one active lease. On each worker card, when active_leases_count is above zero a small lease badge link appears in the card footer and takes you straight to Leases (/leases). This screenshot shows the Leases view when there are no active leases, with its reminder that agents claim task leases when they start queued work while operators can also assign work from the Queue page. If a worker stopped without finishing, an operator can use Reclaim or release on its lease row to return an in_progress task to queued (the assignee is kept, so use Queue's Assigned (still queued) filter to hand it to someone else). The Open queue button returns you to /queue to assign fresh work once capacity frees up.",
        "image": "/guides/workers-and-agent-roster/step-6.webp",
        "imageAlt": "Leases empty-state card explaining task leases with an Open queue button",
        "caption": "Leases page explaining how active leases tie up work and linking back to Queue.",
        "callouts": [],
        "expectedResult": "You should see the Leases message about claiming versus assigning work and the Open queue link back to /queue."
      }
    ],
    "faq": [
      {
        "q": "Why does a worker show Offline on Workers but Never Connected on Agents?",
        "a": "The two pages label slightly different things. The Workers availability map groups never_connected and offline heartbeat states into the single Offline availability filter, while the Agents page displays the raw liveness status badge, including Never Connected for agents with no last_seen_at timestamp."
      },
      {
        "q": "Can a Free worker be slightly stale on heartbeats?",
        "a": "Yes. On the workers/availability endpoint, an agent with status stale (last seen 5 to 60 minutes ago) and no in-progress tasks or active leases counts as free. Check last_heartbeat_age_seconds or Last seen on the card if you want strictly live workers."
      },
      {
        "q": "What happens if I assign work to an Offline worker?",
        "a": "The assignee is saved and the task stays queued (or becomes in_progress if you choose Assign & start), but the work will not progress until that agent's runtime comes back online with valid credentials. Prefer Free or online workers for urgent tasks."
      },
      {
        "q": "Why do tabs like All, Free and Offline have different numbers from /agents statuses?",
        "a": "Workers counts availability buckets (free, busy, offline, disabled) computed from both liveness and current load, whereas Agents counts heartbeat lifecycle statuses (online, stale, offline, never connected, disabled). Busy workers are still online."
      }
    ],
    "relatedSlugs": [
      "task-queue-and-claiming",
      "register-and-manage-agents",
      "live-fleet-monitoring",
      "leases-explained"
    ]
  },
  {
    "slug": "register-and-manage-agents",
    "category": "Agents & fleet",
    "title": "Register and manage agents on the Agents page",
    "audience": "beginner",
    "summary": "Create an agent on /agents, understand roles, model binding, projects and heartbeat badges, and issue scoped tokens so your agent can connect safely.",
    "keywords": [
      "agents page",
      "register agent",
      "new agent",
      "agent roles",
      "model binding",
      "model provider",
      "model id",
      "heartbeat status",
      "never connected",
      "token scopes",
      "create token",
      "delete agent",
      "project access"
    ],
    "readingMinutes": 6,
    "prerequisites": [
      "You can sign in to Mission Control with an admin account (creating agents and issuing tokens requires admin privileges).",
      "Optional: one or more projects already exist if you want to grant project access right away."
    ],
    "routesCovered": [
      "/agents",
      "/agents/[id]"
    ],
    "steps": [
      {
        "title": "Find agents with search and the status filter",
        "body": "Open Agents from the FLEET section of the sidebar (or visit /agents). The subtitle explains the three jobs you do here: register local or remote agents, bind a model, and issue scoped bearer tokens — and notes that status reflects the last authenticated heartbeat. Use the Search agents box to filter by name, role, description or model ID. Beside it, the status dropdown starts on All statuses and also offers online, stale, offline, never connected and disabled, each with its live count in parentheses. The small text next to it (4 of 4 in this screenshot) shows how many agents match. Click Refresh at the top right to fetch fresh agent records after starting or stopping a runtime — the Agents list loads on page open and on Refresh rather than polling the API on a timer, while its relative time labels update every 30 seconds. If filters hide everything, the No agents match these filters state offers a Clear filters button.",
        "image": "/guides/register-and-manage-agents/step-1.webp",
        "imageAlt": "Agents page header with Refresh and New agent buttons, Search agents box and status filter",
        "caption": "Agents header with New agent, Refresh, Search agents and the All statuses filter.",
        "callouts": [],
        "expectedResult": "You should see the Agents heading, New agent and Refresh buttons, Search agents input and the All statuses dropdown showing 4 of 4."
      },
      {
        "title": "Read an agent card at a glance",
        "body": "Each card on the Agents grid summarizes one registered agent. The bold name is a link that opens its detail page (/agents/<id>), and underneath you see its role (or No role set) plus the first 8 characters of its ID. On the right is a status badge such as Never Connected. The three labeled rows show Model (provider and model, or Not bound), Token (only the masked last four characters like •••• ab12 once a token exists, or None yet — never the full secret) and Projects (up to two project name chips plus a +N counter, or None). The bottom bar says Never connected or Last seen … ago and offers a Chat button to message the agent directly, a pencil icon button (titled Edit agent) to edit its profile, and a trash icon button (titled Delete agent) to remove it. Deleting opens a confirmation that warns any tokens issued for that agent stop working and cannot be undone.",
        "image": "/guides/register-and-manage-agents/step-2.webp",
        "imageAlt": "Full Agents grid with four agent cards showing Model Not bound and Token None yet",
        "caption": "Four registered agent cards on /agents, each with Model, Token and Projects rows.",
        "callouts": [],
        "expectedResult": "You should see agent cards with a name link, role badge, status pill, Model, Token and Projects fields, and Chat and icon action buttons."
      },
      {
        "title": "Register a new agent with New agent",
        "body": "Click New agent at the top right to open the Register agent dialog (only admin users can create agents). Name is the only required field — a short, recognizable name up to 120 characters. Role is a free-form label such as coordinator, researcher, builder or docs; it helps people and search understand the agent's job, but does not by itself grant permissions. Use Description to note what the agent does, and use Projects checkboxes to grant it membership in specific projects — project membership is what limits which projects an agent token can see and work in. Click Cancel to discard, or Create agent to save. A confirmation announces Agent “…” created. and the new card appears on the grid. Notice the line under the dialog title: Tokens are issued separately, on the agent page. Registering an agent creates its profile only, so its card initially reads Never connected and Token None yet.",
        "image": "/guides/register-and-manage-agents/step-3.webp",
        "imageAlt": "Register agent modal with Name, Role, Model provider, Scopes, Projects and Create agent",
        "caption": "The Register agent dialog with profile fields, Projects checkboxes and Create agent.",
        "callouts": [],
        "expectedResult": "You should see the Register agent modal with Name required, Role and Description fields, Model provider, Scopes, Projects and the Create agent button."
      },
      {
        "title": "Bind a model and choose sensible scopes",
        "body": "Model provider and Model ID are optional profile settings that tell the agent which model to call by default. Model provider examples in the form hint are flightplan, openai_compatible or ollama, and Model ID is the specific model name (placeholder default). Leaving both blank simply displays Not bound on the card and detail page; you can fill them in later. The Scopes field on this profile form is a comma-separated list stored on the agent record. Actual API permission checks, however, read the scopes on the bearer token presented in the Authorization header — think of profile scopes as defaults or notes and token scopes as the keys that actually unlock endpoints. The six scopes offered by the token manager are listed in this reference card. When you create a token in the UI, all six checkboxes start selected, so uncheck anything the agent does not need and leave at least one selected. Always combine narrow scopes with only the Projects memberships it genuinely needs.",
        "image": "/guides/register-and-manage-agents/step-4.webp",
        "imageAlt": "Reference card explaining Model provider and Model ID plus the six token scopes",
        "caption": "Model binding basics and the six token scopes with plain-English descriptions.",
        "callouts": [],
        "expectedResult": "You should see the model provider/Model ID explanation and the six token scopes with their descriptions and no overlapping text."
      },
      {
        "title": "Edit profiles, open details and read heartbeat status",
        "body": "To change an existing agent's name, role, model binding, scopes or projects, click the pencil icon (Edit agent) on its card — or open the agent and use Edit — and confirm with Save changes in the Edit agent dialog. Clicking the agent's name opens its detail page (/agents/<id>), which also shows its full Agent ID, Created and Last seen timestamps, Token suffix, Scopes and Project chips, plus Chat, Refresh and Delete actions. In this screenshot every card shows Model Not bound, Token None yet and Never connected because none of these agents has authenticated yet. Liveness follows simple time rules once an agent starts making authenticated calls with its token: online means seen within the last 5 minutes, stale means 5 to 60 minutes, and offline means more than 60 minutes. Never Connected (never connected) means it has no last_seen_at timestamp at all. Disabled agents are rejected with HTTP 403 on API requests even if their token secret is still valid.",
        "image": "/guides/register-and-manage-agents/step-5.webp",
        "imageAlt": "Agent cards showing Model, Token and Projects rows with Never connected timestamps",
        "caption": "Model, Token and Projects values on cards that have never connected or been issued a token.",
        "callouts": [],
        "expectedResult": "You should see the Model, Token and Projects rows reading Not bound, None yet and None, along with Never connected labels and Chat buttons."
      },
      {
        "title": "Issue the first token on the agent page and bring it online",
        "body": "After creating the profile, click the agent's name to open its page and scroll to the Credentials section, titled Agent tokens. This screenshot shows its Refresh and Create token buttons and the reminder that secrets are revealed once at creation or rotation. Click Create token (admin required), add an optional Label such as laptop runner so you recognize where it is used, adjust the scope checkboxes if needed, and confirm with Create token. In the Token created dialog, click Copy token immediately and store the secret somewhere safe like a password manager or the agent host's environment as FMC_AGENT_TOKEN — the full value cannot be viewed again after you close the dialog with Done, I saved it. The page's Runtime instructions block shows the export lines for FMC_API_URL, FMC_AGENT_TOKEN and FMC_AGENT_NAME followed by fmc agent run. Once the runtime makes its first authenticated call or heartbeat, the agent's status changes from Never connected to online, and its card's Token row shows the masked •••• suffix.",
        "image": "/guides/register-and-manage-agents/step-6.webp",
        "imageAlt": "Credentials section with Agent tokens heading, liveness note and Create token button",
        "caption": "The Agent tokens card on the agent detail page with its Create token button.",
        "callouts": [],
        "expectedResult": "You should see the Agent tokens card with Create token and Refresh buttons and the note about status turning online after the first authenticated heartbeat."
      }
    ],
    "faq": [
      {
        "q": "Why does my new agent still say Never connected after I created a token?",
        "a": "Creating a token only gives the agent credentials. Its runtime process still has to run on its host with FMC_AGENT_TOKEN (and the API URL) and make an authenticated request. Until then, last_seen_at stays empty."
      },
      {
        "q": "Do I have to bind a model on the Agents page for the agent to run?",
        "a": "Not for registration or basic authentication — Model provider and Model ID are optional profile defaults (shown as Not bound when blank). Whether a specific handler or runtime uses that binding depends on how you run the agent."
      },
      {
        "q": "What is the difference between Role, Scopes and Projects?",
        "a": "Role is a free-form text label for people and search. Scopes are permission strings (such as tasks:read or tasks:write) enforced on each token. Projects controls which projects an agent belongs to and can see or act on."
      },
      {
        "q": "What happens when I delete an agent?",
        "a": "Clicking the trash icon and confirming Delete agent removes the agent from Mission Control and immediately invalidates its tokens. The confirmation states this cannot be undone; if you only want to pause access temporarily, consider revoking or rotating a token instead."
      }
    ],
    "relatedSlugs": [
      "agent-detail-and-token-safety",
      "connect-an-agent-wizard",
      "workers-and-agent-roster",
      "live-fleet-monitoring"
    ]
  },
  {
    "slug": "agent-detail-and-token-safety",
    "category": "Agents & fleet",
    "title": "Agent details, heartbeats and token safety",
    "audience": "beginner",
    "summary": "Read every field on an agent's detail page, interpret heartbeat liveness correctly, and create, rotate or revoke agent tokens without exposing secrets.",
    "keywords": [
      "agent detail page",
      "agent heartbeat",
      "token safety",
      "rotate token",
      "revoke token",
      "create token",
      "FMC_AGENT_TOKEN",
      "token suffix",
      "last seen",
      "never connected",
      "bearer token",
      "agent scopes",
      "token leak"
    ],
    "readingMinutes": 6,
    "prerequisites": [
      "You can sign in with an admin account to create, rotate or revoke agent tokens.",
      "You have an agent profile (or can create one from /agents) and know how to run commands on the agent host."
    ],
    "routesCovered": [
      "/agents/[id]",
      "/agents"
    ],
    "steps": [
      {
        "title": "Open an agent page and use its header actions",
        "body": "From the Agents page (/agents), click any agent's name to open its detail page at /agents/<id> — the <id> part is that agent's UUID. The All agents link above the title takes you back to the roster. Next to the agent name you see a short description (or No description for this agent yet.) and four action buttons: Chat opens a direct message thread with this agent, Refresh reloads the agent record from the server, Edit opens the Edit agent dialog, and Delete opens a removal confirmation. The page does not poll the server on a timer — its clock updates relative text like Last seen every 30 seconds, so click Refresh after restarting a runtime. Below the buttons sit the status badge (Never Connected here), the role badge (researcher) and the registration date. Choosing Delete and confirming Delete agent removes the agent from Mission Control, stops its tokens from working and returns you to /agents.",
        "image": "/guides/agent-detail-and-token-safety/step-1.webp",
        "imageAlt": "Agent detail header for Atlas Researcher with Chat, Refresh, Edit and Delete buttons",
        "caption": "Agent header with All agents link, status badge and Chat, Refresh, Edit and Delete.",
        "callouts": [],
        "expectedResult": "You should see the All agents link, the agent name heading, Never Connected and researcher badges, and the Chat, Refresh, Edit and Delete buttons."
      },
      {
        "title": "Read Profile & binding and token metadata safely",
        "body": "The Profile & binding card shows how this agent is identified and which model it should call. Agent ID is the full UUID with a Copy button for pasting into scripts or API paths (it is not a secret). Role is the free-form label set in the profile. Model provider and Model ID display the default model binding or Not bound when blank. Created and Last seen show exact timestamps (Last seen reads Never until the agent first authenticates). Token suffix shows only the last four characters of the latest token as •••• ab12, or No token issued yet — even this masked suffix never lets anyone log in. Scopes shows stored scope badges or Not restricted when the profile list is empty. On the right edge of this crop you can also see the start of the Runtime instructions environment block, which includes a placeholder <create a token below> rather than a real secret.",
        "image": "/guides/agent-detail-and-token-safety/step-2.webp",
        "imageAlt": "Profile fields showing Agent ID, Copy, Model, Last seen, Token suffix and runtime env block",
        "caption": "Profile & binding values on the left and the runtime environment block on the right.",
        "callouts": [],
        "expectedResult": "You should see AGENT ID with Copy, ROLE, MODEL PROVIDER, MODEL ID, CREATED, LAST SEEN and TOKEN SUFFIX labels plus the export environment lines."
      },
      {
        "title": "Connect the runtime and read heartbeat liveness",
        "body": "The Runtime instructions card on the right tells you exactly how to point a local runtime at this server. Its Environment block exports FMC_API_URL, FMC_AGENT_TOKEN and FMC_AGENT_NAME and then runs fmc agent run. Copy commands copies that snippet as a template — remember to replace <create a token below> with the real secret you saved on your own machine before running it. Below the block, the page notes that the token is sent as Authorization: Bearer <token> on every API call, and that MCP clients can use the same token against the /api/mc/mcp endpoint or via fmc mcp serve. The status note at the bottom right (visible in full view) explains liveness: status turns online after the first authenticated heartbeat and becomes stale / offline as heartbeats stop. More precisely, any authenticated call with the agent's token refreshes Last seen: online means within 5 minutes, stale means 5 to 60 minutes, offline means over 60 minutes, and never_connected means never seen. The bundled runtime sends heartbeats every 15 seconds by default (FMC_HEARTBEAT_INTERVAL).",
        "image": "/guides/agent-detail-and-token-safety/step-3.webp",
        "imageAlt": "Full agent detail page showing Profile and binding, Runtime instructions and Agent tokens",
        "caption": "Full agent detail page with runtime environment template, liveness note and token card.",
        "callouts": [],
        "expectedResult": "You should see the Runtime instructions card with the export commands, Copy commands button and the note about status turning online after the first authenticated heartbeat."
      },
      {
        "title": "Create a token and save the one-time secret",
        "body": "Scroll down to the CREDENTIALS card titled Agent tokens. Its subtitle says you can issue, rotate and revoke bearer tokens here and that secrets are revealed once at creation or rotation. Click Create token (admin only): add an optional Label like laptop runner to remember which machine uses it, adjust the six scope checkboxes (all start checked; keep at least one selected), and click the dialog's Create token button. The Token created dialog now displays the full secret once under Bearer token beside Copy token. Click Copy token and save it in a password manager or local secret store first, then click Done, I saved it to close. Mission Control stores only a hash of the token and its last four characters, so once you close that dialog nobody can look up the full value again — never paste it into chat, task messages, tickets or screenshots. Once tokens exist, each row below the header shows its label, status badge, masked •••• suffix, scopes, created and last-used dates, plus its own Rotate and Revoke buttons.",
        "image": "/guides/agent-detail-and-token-safety/step-4.webp",
        "imageAlt": "Agent tokens credentials card explaining one-time secrets with Create token button",
        "caption": "The Agent tokens panel header describing one-time secret reveal and Create token.",
        "callouts": [],
        "expectedResult": "You should see the Agent tokens heading, the sentence about secrets being revealed once, and the Refresh and Create token buttons."
      },
      {
        "title": "Handle the token in your shell without exposing it",
        "body": "On the machine where the agent will run, avoid typing the secret directly into a command argument or pasting it into a visible prompt where it lands in shell history. The example here uses read -rsp to read into FMC_AGENT_TOKEN without echoing characters to the terminal, exports FMC_API_URL, and saves a copy in a private file in your home directory protected with umask 077 and chmod 600 (owner read/write only, never inside a git repo). It then tests the token by printing only the HTTP status code from GET /api/mc/agents?limit=1: 200 means the token authenticated and has the tasks:read scope this endpoint checks; 401 means the secret is invalid, rotated away or revoked; 403 means the token authenticated but lacks a needed scope or the agent is disabled. Because the agent detail page's copy template contains a placeholder, testing before starting a long-running process saves a lot of debugging. Prefer exporting variables only in the runtime's shell or service environment rather than sharing config files.",
        "image": "/guides/agent-detail-and-token-safety/step-5.webp",
        "imageAlt": "Terminal card with hidden token read, chmod 600 file storage and HTTP status test",
        "caption": "Safe shell pattern for reading a token without echo and checking HTTP status.",
        "callouts": [],
        "expectedResult": "You should see the hidden read command, chmod 600 file permission command and a curl check that prints only an HTTP status code."
      },
      {
        "title": "Rotate or revoke tokens without breaking the fleet",
        "body": "Use Rotate to replace a secret on a schedule or after a suspected leak, and Revoke to shut a credential off without replacing it. The reference card lists the exact button and dialog labels. Rotate opens Rotate this token?: the replacement keeps the same scopes, and the current secret stops working immediately — there is no grace period when both work. Confirming with Rotate token opens Token rotated showing the new secret once. Copy and save the new secret on the agent host first, then close with Done, I saved it. Revoke opens Revoke this token? warning that requests are rejected immediately and this cannot be undone; confirming Revoke token blocks that secret and removes it from the refreshed token list. Expect the running agent to stop when its old secret fails: the fmc-agent runtime treats HTTP 401 or 403 credential rejection as fatal and exits with code 2. Update its environment or config file and relaunch with fmc agent run (or --once on a configured agent for a single-cycle smoke test).",
        "image": "/guides/agent-detail-and-token-safety/step-6.webp",
        "imageAlt": "Guide card listing exact Rotate and Revoke click steps and token safety reminder",
        "caption": "Step-by-step reference for rotating versus revoking from the token list.",
        "callouts": [],
        "expectedResult": "You should see clear numbered steps for Rotate (Rotate token, Copy token, Done, I saved it) and Revoke (Revoke token) with no real secret values."
      }
    ],
    "faq": [
      {
        "q": "Can I get a second look at a token secret after closing the dialog?",
        "a": "No. Only a cryptographic hash and the last four characters are stored, so Mission Control cannot reconstruct the secret. If you lost it, click Rotate on that token to issue a fresh secret immediately (the old one stops working)."
      },
      {
        "q": "Is there a way to avoid handling the raw token by hand at all?",
        "a": "Yes. The CLI command fmc agent enroll (with --agent-id <uuid> for an existing agent) mints a token and writes it straight to ~/.config/fmc/agent.json with mode 0600 without printing or logging it. The /connect page also offers Mint enrollment code and a one-command fmc agent pair flow that stores the issued token with mode 0600."
      },
      {
        "q": "Why did my agent process exit right after I rotated its token?",
        "a": "Rotating invalidates the old secret immediately. The next API call with the old token returns HTTP 401 (or 403 for a disabled agent), and the bundled fmc-agent runtime treats that credential rejection as fatal and exits with code 2. Update its stored token or environment and restart it."
      },
      {
        "q": "Will a token with every scope selected let my agent access every project?",
        "a": "No. Scopes control which kinds of API actions the token can perform, while project visibility and agent_project_ids membership also restrict which projects' tasks and agents it can reach. Bind only the Projects this agent actually needs."
      }
    ],
    "relatedSlugs": [
      "register-and-manage-agents",
      "connect-an-agent-wizard",
      "workers-and-agent-roster",
      "live-fleet-monitoring"
    ]
  },
  {
    "slug": "live-fleet-monitoring",
    "category": "Agents & fleet",
    "title": "Watch live agent activity on the Live page",
    "audience": "beginner",
    "summary": "Read Live sessions cards, run events, token burn and stream badges on /live, and follow a calm step-by-step checklist when an agent goes quiet.",
    "keywords": [
      "live page",
      "live sessions",
      "agent activity",
      "run events",
      "live sse",
      "polling 6s",
      "token consumption",
      "run cost",
      "session card",
      "agent offline",
      "agent quiet",
      "heartbeat liveness",
      "steer agent"
    ],
    "readingMinutes": 5,
    "prerequisites": [
      "You can sign in to Mission Control (the Live stream uses your operator session).",
      "At least one agent is registered; agents appear on /live as soon as they exist on your roster."
    ],
    "routesCovered": [
      "/live",
      "/agents",
      "/tasks/[id]",
      "/sessions/[id]"
    ],
    "steps": [
      {
        "title": "Open Live sessions and understand the stream badge",
        "body": "Open Live from the FLEET section (or visit /live) to reach Live sessions. Despite the name, Mission Control does not create separate session records: each session card is derived from an agent on your roster, so every registered agent appears here and cards sort with busy agents (those with open tasks) first, then alphabetically by name. At the top-left of the hero banner sit two badges: Fleet live operations and the connection badge, which reads Live SSE in this screenshot. Live SSE means the browser has an open real-time event stream from /api/mc/events/stream using your signed-in operator session; Connecting means it is still connecting, and Polling (6s) (amber) means the stream dropped and it is retrying. Even on Live SSE the page refreshes automatically every 6 seconds and immediately on relevant stream events, as the Snapshot line under the header reminds you. Automatic 6-second refresh pauses while the browser tab is hidden. Agent roster takes you to /agents and Connect agent to /connect.",
        "image": "/guides/live-fleet-monitoring/step-1.webp",
        "imageAlt": "Live sessions hero banner with Live SSE badge and Agent roster and Connect agent links",
        "caption": "Live sessions banner showing Live SSE, auto-refresh note and top-right links.",
        "callouts": [],
        "expectedResult": "You should see the Live sessions heading, the Live SSE badge, the auto-refreshes every 6s note, and the Agent roster and Connect agent buttons."
      },
      {
        "title": "Read the four fleet stats and filter sessions",
        "body": "The four stat cards summarize the whole roster, not just what passes your filter. Active sessions counts agents that have at least one open task (in_progress, queued or blocked), and its hint shows how many agents are on the roster — here 4 active sessions and 4 agents on roster. Online agents counts agents whose liveness status is online, with hint Seen in the last 5 minutes; here it is 0, a hint that assigned work is sitting idle because no runtime is checking in. Tokens consumed sums input and output tokens from run events, and Run cost sums reported runtime cost — both are 0 here because no usage events have been recorded. The search box (placeholder Filter sessions by name, status, task or activity…) matches agent name, agent ID, liveness status, current task title or status, latest run event text or latest message text, and the line beside it reads Showing X of Y sessions. When nothing matches, the No sessions match your filter state offers a Clear filter button. The 2 active or 3 active badges on card headers count open tasks on that agent.",
        "image": "/guides/live-fleet-monitoring/step-2.webp",
        "imageAlt": "Four Live stat cards, session filter box and tops of agent session cards",
        "caption": "Live stat cards, the session filter box and session card headers with task badges.",
        "callouts": [],
        "expectedResult": "You should see Active sessions, Online agents, Tokens consumed and Run cost cards, the filter input and session card headers such as Atlas Researcher."
      },
      {
        "title": "Read Current task, activity text, tokens and steering",
        "body": "Each card body starts with Current task. Mission Control picks one open task for the agent — preferring in_progress over queued over blocked, then most recently updated — and shows its title, a task status badge (Queued on the left card, In Progress on the right here) and an Open task link. Keep that badge separate from the agent's liveness pill at the top of the card: a task can say In Progress while the agent is Never Connected, because board status only changes when someone updates it. Below is the activity summary: its small label switches between Latest run event and Latest message (with a relative time on the right when a timestamped item exists), and the text shows the newest run event body, else the latest message, else Working on <task title>, else No activity recorded yet. The footer of this block shows input/output token counts (0 in · 0 out here) and run cost ($0.00). Below that row on the full card is a message box (placeholder Message <agent>…) with a send arrow button for steering the agent directly. A Session link at the card's top right opens /sessions/<agent_id>.",
        "image": "/guides/live-fleet-monitoring/step-3.webp",
        "imageAlt": "Session card bodies showing Current task titles, status badges, Open task and activity text",
        "caption": "Current task boxes, Latest message summary and token and cost totals on cards.",
        "callouts": [],
        "expectedResult": "You should see Current task headings, Queued and In Progress badges, Open task links, Working on … activity lines and 0 in · 0 out counters."
      },
      {
        "title": "Follow run updates on the task and session views",
        "body": "Click Open task (or the task title) under Current task to open the task page (/tasks/<task_id>), shown here. Its Status & workflow card has buttons for queued, in progress, review, blocked, done, failed and cancelled that transition status and push changes to the board. RUN CONSUMPTION shows summed tokens and cost, and the Run event timeline card (subtitle visible: 0 events · newest first · updates live over SSE) lists events newest-first. Filter pills narrow the list to all, progress, status, output, usage, error, started or completed. With no events yet, the timeline explains No run events recorded yet and that runtimes publish progress, output and usage there. The bundled fmc-agent runtime posts started, output and completion/usage events by default (toggle FMC_RUN_EVENTS_ENABLED) and scrubs known secrets before sending. Or click Session on a Live card to open /sessions/<agent_id>, with Agent output console (Follow output) and Unified activity stream.",
        "image": "/guides/live-fleet-monitoring/step-4.webp",
        "imageAlt": "Task page workflow statuses, run consumption and Run event timeline filter buttons",
        "caption": "Task lifecycle buttons, run consumption and the live Run event timeline filters.",
        "callouts": [],
        "expectedResult": "You should see the queued through cancelled status buttons, RUN CONSUMPTION totals, and the Run event timeline card with its filter pills."
      },
      {
        "title": "Read and publish run events through the API",
        "body": "Custom agents can read and publish the run events behind Live. GET /api/mc/run-events needs tasks:read and accepts task_id, agent_id, event_type, limit (1–500, default 100) and offset, returning newest-first items plus total. Agent tokens may only query their own events — passing another agent_id returns 403 — and an unknown event_type returns HTTP 422 listing valid values. Publishing with POST /api/mc/tasks/{task_id}/run-events needs tasks:write and returns 201 Created with the saved event. Agent callers always post under their own identity and must have access to the task. tokens_in, tokens_out and cost_usd default to zero when omitted; including them on usage or progress events is what makes the card's token counters, Tokens consumed and Run cost grow. Keep scripts on these REST endpoints: the panel's SSE stream at /api/mc/events/stream requires a signed-in human operator session, so agent bearer tokens get HTTP 403 there.",
        "image": "/guides/live-fleet-monitoring/step-5.webp",
        "imageAlt": "Terminal card with curl examples to list and post task run events",
        "caption": "Example API calls for listing run events and posting a progress event.",
        "callouts": [],
        "expectedResult": "You should see the GET /api/mc/run-events curl with event_type and limit parameters and the POST /run-events curl with a JSON progress payload."
      },
      {
        "title": "What to do when an agent goes quiet",
        "body": "Work down this checklist. First, separate liveness from task status: an In Progress task on an agent that says Never Connected or Offline usually means work was assigned but no runtime is checking in. Check Online agents on /live (online = seen within 5 minutes, stale = 5–60 minutes, offline = over 60) and Last seen — the worker cards here all say Last seen never, so those runtimes never authenticated. Second, nudge it via the Live card message box or Chat on the worker card (shown here) and watch for a reply or run event. Your message does not update Last seen; only the agent calling the API does. Third, click View agent to check Token suffix is not No token issued yet and the token has tasks:read and tasks:write scopes. Fourth, check host logs: HTTP 401/403 with exit code 2 means a bad or revoked token, missing scope or disabled agent — fix it and restart fmc agent run with the right FMC_API_URL. Finally, reclaim stuck leases on /leases and reassign work on /queue.",
        "image": "/guides/live-fleet-monitoring/step-6.webp",
        "imageAlt": "Worker cards with Current tasks, Last seen never and Chat and View agent links",
        "caption": "Worker card Last seen and task list with Chat and View agent shortcuts.",
        "callouts": [],
        "expectedResult": "You should see Last seen values, current task titles and the Chat and View agent buttons you can use to investigate a quiet agent."
      }
    ],
    "faq": [
      {
        "q": "Why is Active sessions 4 when Online agents is 0?",
        "a": "Active sessions counts agents that have open tasks assigned (in_progress, queued or blocked), whereas Online agents counts runtimes that authenticated within the last 5 minutes. Tasks assigned to agents that are offline or never connected still count as open."
      },
      {
        "q": "What does the Polling (6s) badge mean — is monitoring broken?",
        "a": "Not broken. It means the browser's real-time SSE connection is not currently established, so the page is relying on its 6-second background refresh timer (while the tab is visible). The page keeps retrying the stream with backoff and returns to Live SSE automatically once the stream reconnects."
      },
      {
        "q": "Why are Tokens consumed and Run cost still zero?",
        "a": "Both totals are summed strictly from reported run events. If no run events with token or cost fields have been posted yet — or run events are disabled on the runtime — the totals stay 0 even if tasks have changed status."
      },
      {
        "q": "Does messaging an agent from a Live card wake it up?",
        "a": "If the bundled runtime is running, yes: its push listener wakes on message.created over SSE and otherwise picks up new messages on its poll interval (3 seconds by default). Sending a message does not by itself mark an offline agent online; only the agent contacting the API with valid credentials does."
      }
    ],
    "relatedSlugs": [
      "sessions-output-and-follow-ups",
      "agent-detail-and-token-safety",
      "workers-and-agent-roster",
      "leases-explained"
    ]
  },
  {
    "slug": "sessions-output-and-follow-ups",
    "category": "Agents & fleet",
    "title": "Read agent session output and send a follow-up",
    "audience": "beginner",
    "summary": "Open an agent session page from Live sessions, read the run output console and activity stream, interrupt stuck work safely, and send follow-up instructions that wake the agent.",
    "keywords": [
      "agent session",
      "session output",
      "output console",
      "follow-up",
      "follow up",
      "interrupt session",
      "send follow-up",
      "session controls",
      "live sessions",
      "activity stream",
      "steer agent",
      "agent output",
      "session detail",
      "continue session",
      "operator message",
      "full chat thread",
      "agent logs",
      "wake agent"
    ],
    "readingMinutes": 7,
    "prerequisites": [
      "You can sign in to your self-hosted Mission Control web panel.",
      "At least one agent is registered on the Agents roster so it appears on Live sessions."
    ],
    "routesCovered": [
      "/sessions/[id]",
      "/live",
      "/messages",
      "/tasks/[id]"
    ],
    "steps": [
      {
        "title": "Open a session page from Live sessions",
        "body": "A session detail page lives at `/sessions/<id>` and is not a separate item in the left sidebar. Open `Live sessions` (`/live`) and find the agent card you want to inspect. Click the cyan `Session` link at the top-right of that card (next to the status badge). Despite the word \"session\" in the URL, `<id>` is filled with the agent's ID - the same value shown in the `AGENT ID` box on the session page. On the Live sessions page you can narrow a long list with the filter box labeled `Filter sessions by name, status, task or activity…`. If a link points to an agent that was removed, the page shows an `Agent session not found` card with a `Back to Live` link instead.",
        "image": "/guides/sessions-output-and-follow-ups/step-1.webp",
        "imageAlt": "Live sessions KPI cards, session filter input, and agent cards with Session links",
        "caption": "Start on Live sessions (/live) and click Session at the top-right of an agent card.",
        "callouts": [],
        "expectedResult": "You should see the session detail page open with the agent's name as the main heading, a status badge, and a Back to Live link at the top-left."
      },
      {
        "title": "Check the header controls and summary cards",
        "body": "At the top of `/sessions/<id>`, four controls sit above the agent's name: `Back to Live` returns to `/live`, the stream badge (such as `Live SSE`) shows whether live push events are connected, `Full chat thread` opens this agent's conversation on `/messages`, and `Refresh` reloads activity, tasks, and control state immediately. The page also refreshes itself every 4 seconds while the tab is visible. Under the agent's name and status badge, four summary cards give you the vital numbers: `Model` (with the agent's role underneath), `Last seen` (how long since an authenticated check-in, plus how many projects the agent belongs to), `Tokens (recent run events)` (input and output tokens summed from run events), and `Estimated run cost` (running dollar total plus active task count). When an agent has never connected, Last seen shows `never` and token counts stay at zero until it starts reporting runs.",
        "image": "/guides/sessions-output-and-follow-ups/step-2.webp",
        "imageAlt": "Session page header with Back to Live, Full chat thread, Refresh, and the four summary cards",
        "caption": "Header controls and the four summary cards at the top of an agent session page.",
        "callouts": [],
        "expectedResult": "You should see Back to Live, Full chat thread, and Refresh along the top, with Model, Last seen, Tokens, and Estimated run cost cards underneath."
      },
      {
        "title": "Inspect Current tasks and the agent ID",
        "body": "Below the summary cards, the left column starts with `Current tasks` (`Open tasks assigned to this agent.`). Mission Control treats `queued`, `in_progress`, and `blocked` tasks as active for this card, so work waiting in the queue appears alongside tasks the agent is running right now. Each task row shows its title (a link that opens `/tasks/<id>`), a colored status badge such as `Queued`, and a short description snippet. Finished or cancelled work is tucked out of the way under the collapsed disclosure `Recent completed / closed tasks` with a count in parentheses - click that row to expand or collapse it. At the bottom of the card, `AGENT ID` displays the full agent UUID in a code box. That UUID is the exact `<id>` used in the browser address bar for `/sessions/<id>`, so you can confirm you are looking at the right agent even when names are similar.",
        "image": "/guides/sessions-output-and-follow-ups/step-3.webp",
        "imageAlt": "Current tasks card showing two queued tasks, Recent completed tasks disclosure, and the full Agent ID",
        "caption": "Current tasks lists queued, running, and blocked tasks plus the full Agent ID at the bottom.",
        "callouts": [],
        "expectedResult": "You should see open task titles with status badges and an Agent ID row matching the ID in the page URL."
      },
      {
        "title": "Read the Agent output console and activity stream",
        "body": "In the right column, `Agent output console` streams live run output from this session's tasks, including streaming CLI output. Each line looks like `[HH:MM:SS] [type] message` with UTC time, and includes `started`, `progress`, `output`, `completed`, and `error` events while skipping internal usage and status bookkeeping rows. Keep `Follow output` checked to have the console automatically scroll to the newest line as output arrives; uncheck it to read older lines without being pulled to the bottom. When no run events exist yet, the console displays `Waiting for agent output…` as in this screenshot. Below the console, `Unified activity stream` merges run events with direct and task messages (newest first) and offers filter chips: `All activity`, `Progress`, `Status`, `Output`, `Usage`, `Error`, `Started`, `Completed`, and `Messages`. Use `Error` or `Completed` to jump straight to failures or finished steps.",
        "image": "/guides/sessions-output-and-follow-ups/step-4.webp",
        "imageAlt": "Agent output console with Follow output checked and Unified activity stream filter chips below",
        "caption": "The Agent output console and Unified activity stream side-by-side with the rest of the page.",
        "callouts": [
          "1: Run lines appear in this console area; before the first run event it shows \"Waiting for agent output...\"."
        ],
        "expectedResult": "You should see new console lines append automatically when Follow output is checked, and filter chips update the stream below."
      },
      {
        "title": "Interrupt stuck work safely with Session controls",
        "body": "Scroll down the left column past `Current tasks` to find `Session controls` (in our screenshot its card header is right at the bottom edge of the first viewport). Interrupting uses a two-click confirmation so a stray click cannot stop work. Optionally fill in `Interrupt note (optional)` first (up to 1,000 characters). Click `Interrupt session` and the button row swaps to red `Confirm interrupt` and `Cancel`. Click `Cancel` to back out cleanly, or `Confirm interrupt` to send the interrupt. Under the hood Mission Control posts to `/api/mc/sessions/<id>/interrupt` with `cancel_task: true`, cancelling an associated active task along with the run. The `Session controls` badge flips from `Ready` to `Interrupted`, the status line reads `Interrupted — awaiting follow-up`, and a notice confirms `Session interrupted and active task cancelled.` (or that no active task was cancelled).",
        "image": "/guides/sessions-output-and-follow-ups/step-5.webp",
        "imageAlt": "Terminal card listing the Session controls interrupt steps and the matching curl POST request",
        "caption": "Interrupting is a two-click flow in Session controls backed by a POST to the interrupt endpoint.",
        "callouts": [],
        "expectedResult": "You should see the Session controls badge switch to Interrupted and a green notice confirming the session was interrupted."
      },
      {
        "title": "Send a follow-up instruction that wakes the agent",
        "body": "Still inside `Session controls`, find the `Follow-up instruction` textarea (up to 4,000 characters). This is how you resume or redirect an agent after an interrupt or a pause. Write a clear next step - for example, what to skip, a new constraint, or a corrected approach - and click `Send follow-up` (the button is disabled while the box is empty). Mission Control sends your text to the agent's continue endpoint (`/api/mc/sessions/<id>/continue`). A green banner confirms `Follow-up sent — the agent will receive it on its next poll.`, and an active interrupt is cleared so the status returns to ready. Remember that follow-up instructions are picked up when the agent checks in, so an offline agent receives the instruction on its next poll after reconnecting. Further down the left column, the separate `Operator message` card with its `Send message` button posts a direct steering chat message without clearing an interrupt.",
        "image": "/guides/sessions-output-and-follow-ups/step-6.webp",
        "imageAlt": "Terminal card showing the Follow-up instruction field and matching curl POST to the continue endpoint",
        "caption": "Send follow-up clears an interrupt and queues your next instruction for the agent's next poll.",
        "callouts": [],
        "expectedResult": "You should see the green confirmation banner \"Follow-up sent — the agent will receive it on its next poll.\" inside Session controls."
      },
      {
        "title": "Continue in the full chat thread or send a directive",
        "body": "When you want a two-way conversation rather than a run-control command, click `Full chat thread` at the top of the session page. It opens `/messages?agent_id=<id>` with this agent already selected in the two-pane Chat workspace. The composer at the bottom of that pane has two toggle buttons: `Message` for a normal chat note and `Directive` for a formal instruction the agent will acknowledge and execute. Switching to `Directive` changes the submit button label to `Send directive` and posts to the directives endpoint. In `Message` mode the button reads `Send`. Both modes accept up to 4,000 characters with a live counter next to `Enter to send · Shift+Enter for newline`, and your input clears once the message is sent. For quick notes without leaving `/sessions/<id>`, use the `Operator message` card (`Send message`) on the session page instead. Messages to an offline agent are stored and delivered when its runtime reconnects.",
        "image": "/guides/sessions-output-and-follow-ups/step-7.webp",
        "imageAlt": "Close-up of the Messages composer showing Message and Directive modes, Enter hint, input box, and Send button",
        "caption": "Full chat thread lands on the Chat composer, which supports Message and Directive modes.",
        "callouts": [],
        "expectedResult": "You should see your message or directive appear in the chat thread and the composer box clear after sending."
      }
    ],
    "faq": [
      {
        "q": "Why does /sessions/<id> show Agent session not found?",
        "a": "The `<id>` in the address bar must be a real, accessible agent ID from your roster. If an agent was deleted, an old bookmark points to a stale ID, or your account cannot access it, Mission Control shows the Agent session not found card with a Back to Live link. Open Live sessions and click Session on a live card to get a fresh URL."
      },
      {
        "q": "Why is the Agent output console stuck on \"Waiting for agent output...\"?",
        "a": "The console renders timestamped run events of types started, progress, output, completed, and error. Until the agent emits one of those events - for example because the agent runtime is offline or never connected - there are no console lines to draw. Current tasks and the summary cards still show assigned work, and live stream events plus the 4-second polling fill the console once runs start."
      },
      {
        "q": "What is the difference between Send follow-up and Send message?",
        "a": "Send follow-up lives inside Session controls and calls the session continue endpoint: it clears an active interrupt and wakes the agent with your next instruction. Send message lives in the Operator message card and posts a direct chat message to the agent thread. Use follow-up to resume or redirect a paused run, and message for an extra steering note."
      },
      {
        "q": "Does interrupting a session delete completed work?",
        "a": "No. Interrupting cancels the active run and cancels the associated active task when one is running (the UI passes cancel_task true). Past task results, existing messages, and earlier run events stay visible in Current tasks, the console, and the Unified activity stream."
      }
    ],
    "relatedSlugs": [
      "live-fleet-monitoring",
      "leases-explained",
      "operator-chat-messages",
      "agent-detail-and-token-safety",
      "task-detail-page-and-comments"
    ]
  },
  {
    "slug": "leases-explained",
    "category": "Agents & fleet",
    "title": "Understand agent leases so work never gets stuck",
    "audience": "beginner",
    "summary": "Learn what agent leases are on the Leases page, how TTL countdowns and heartbeats keep them alive, how resource locks work, and when to release or reclaim stale work.",
    "keywords": [
      "leases",
      "agent leases",
      "task leases",
      "resource leases",
      "lease expiry",
      "TTL",
      "countdown",
      "heartbeat",
      "reclaim lease",
      "release task",
      "extend lease",
      "stuck task",
      "gpu lock",
      "resource lock",
      "lease renewal",
      "worker offline",
      "queue lease",
      "stale lease",
      "exclusive lock"
    ],
    "readingMinutes": 7,
    "prerequisites": [
      "You can sign in to your self-hosted Mission Control web panel with an operator account.",
      "Helpful but optional: one or more agents registered and queued tasks on the board."
    ],
    "routesCovered": [
      "/leases",
      "/queue",
      "/workers"
    ],
    "steps": [
      {
        "title": "Open Leases and learn the two tabs",
        "body": "Open `Leases` (`/leases`) from the fleet navigation. A lease is a temporary reservation: it says \"this agent owns this task or resource for a limited time unless it renews.\" The page header explains the two live behaviors right away - TTL countdowns tick locally on your screen every second, and the lease list refreshes from the server every 8 seconds. Use `Refresh` whenever you want an instant reload without waiting for the 8-second timer. Two tabs switch what you are looking at: `Task leases` (with a badge showing how many active task leases exist) and `Resource leases` (with a badge for active resource locks). On the right, four filter buttons narrow rows by status: `Active` (selected by default), `All`, `Expired`, and `Released`. The cyan `Acquire resource lease` button opens the form for reserving named hardware or files, which we cover in a later step.",
        "image": "/guides/leases-explained/step-1.webp",
        "imageAlt": "Leases page header with Acquire resource lease and Refresh buttons, Task and Resource lease tabs, and status filters",
        "caption": "The Leases header, the Task leases and Resource leases tabs, and the Active/All/Expired/Released filters.",
        "callouts": [],
        "expectedResult": "You should see the Leases heading, the Task leases and Resource leases tabs, and the Active filter selected by default."
      },
      {
        "title": "See where task leases come from on the Queue",
        "body": "Task leases do not appear out of nowhere - an agent gets a task lease when it starts working a queued task, or when an operator starts work for it. On the Queue page (`/queue`), the `Ready, unassigned tasks` panel spells out the difference between two ways to hand out work: plain assigning sets the task owner and keeps the task in `queued` status (no lease claimed yet), whereas `Assign & start` claims a lease for the agent and starts the task immediately. Queue controls like `Project filter` and `Assignment filter` help you find the work you want to start. Lower down, the `Agent workloads` table shows per-agent columns for `QUEUED`, `IN PROG.`, and `LEASES` alongside `AVAILABILITY`, with an `Open full roster` link to `/workers`. If you ever see a task marked in progress while an agent has 0 leases, this table helps you spot the mismatch quickly.",
        "image": "/guides/leases-explained/step-2.webp",
        "imageAlt": "Queue page Ready unassigned tasks panel and Agent workloads table with a LEASES column",
        "caption": "Queue explains Assign & start (claims a lease and starts work) and lists each agent's lease count.",
        "callouts": [],
        "expectedResult": "You should see the Assign & start note under Ready, unassigned tasks and a LEASES column in the Agent workloads table."
      },
      {
        "title": "Understand empty states and lease rows",
        "body": "When nothing matches your current tab and filter, Mission Control shows a dashed empty-state card instead of a blank page. On the `Active` filter it reads `No active leases right now` with the explanation that agents claim task leases when they start queued work, or operators can assign work from the Queue page - plus an `Open queue` button that takes you straight to `/queue`. Switching status filters changes the empty message to match: `No expired leases` for `Expired`, `No released leases` for `Released`, and `No leases recorded yet` for `All`. Our screenshot was taken in a quiet demo environment with zero active leases, which is normal on a freshly started instance. When leases are active, each row shows the task title as a link to `/tasks/<id>` (or a `resource_key` in mono font on the Resource tab), a status badge, a `Holder` link to the agent profile, `Leased` and `Expires` timestamps, and a live countdown clock on the right.",
        "image": "/guides/leases-explained/step-3.webp",
        "imageAlt": "Empty state card reading No active leases right now with Open queue button on the Leases page",
        "caption": "A healthy idle Leases page shows an empty state with an Open queue shortcut rather than an error.",
        "callouts": [],
        "expectedResult": "You should see No active leases right now with an Open queue button when the Active filter has no matching leases."
      },
      {
        "title": "How TTL expiry rescues work when a worker stops responding",
        "body": "The TTL (time to live) is the safety net that keeps a crashed or disconnected worker from holding work hostage forever. When a task lease is claimed through the API, its default TTL is 300 seconds (5 minutes), and the server accepts values from 15 to 86,400 seconds. While working, agents send heartbeats to renew their lease before time runs out. If a worker stops sending heartbeats, the countdown on screen ticks down to `00:00` (it clamps at zero and never goes negative, and Mission Control estimates clock offset from the server so a slightly wrong laptop clock will not skew the timer). On the server side, a lease sweep marks the expired lease `expired` and automatically returns an `in_progress` task back to `queued` - keeping the same assignee so it can be claimed and retried - as long as no other active lease covers that task. Expired resource locks also expire so their keys unlock. Check the `Expired` filter to review leases that timed out.",
        "image": "/guides/leases-explained/step-4.webp",
        "imageAlt": "Terminal card explaining task lease TTL defaults, claim and heartbeat APIs, and automatic expiry requeue rules",
        "caption": "TTL and heartbeat rules plus the automatic expiry path that returns stalled tasks to queued.",
        "callouts": [],
        "expectedResult": "You should see the heartbeat renewal endpoints and the four-step expiry sequence explaining how in-progress tasks return to queued."
      },
      {
        "title": "Use Release task, Extend 5m, or Reclaim on an active lease",
        "body": "When you do not want to wait for a TTL to run out, open `Task leases` with the `Active` filter and look at the buttons on an active lease row. `Extend 5m` sends a heartbeat that pushes the lease expiry out to five minutes from now - handy when you know an agent is making progress slowly and just needs more time. `Release task` ends the lease cleanly on behalf of the holder; if the task was `in_progress`, it returns to `queued` so another agent can pick it up. `Reclaim` is the operator force-release button for stuck or misbehaving holders: clicking it opens a confirmation dialog titled `Reclaim this task lease?` explaining that it revokes the lease and returns the task to the queue. Nothing happens until you click the red `Reclaim lease` button inside that dialog. After any of these actions the row updates and a green banner confirms what changed (for example, `Reclaimed lease on “<task>”; task returned to queue.`).",
        "image": "/guides/leases-explained/step-5.webp",
        "imageAlt": "Terminal card comparing Release task, Extend 5m, and Reclaim buttons with their endpoints and notices",
        "caption": "The three active-lease row actions: Release task, Extend 5m, and Reclaim with its confirm dialog.",
        "callouts": [],
        "expectedResult": "You should see the API endpoints for release, heartbeat, and reclaim and know which button needs confirmation."
      },
      {
        "title": "Reserve exclusive locks with Resource leases",
        "body": "Switch to the `Resource leases` tab (or click `Acquire resource lease`) to reserve named shared resources like `gpu:0`, `browser-profile-1`, or `repo:main`. These locks use mutual exclusion: once an agent holds `gpu:0`, no other agent can acquire that same key until it is released or expires. In the `Acquire resource lease` modal, `Resource key` is required and allows 1-200 characters: letters, digits, and `. _ : / -` with no spaces. `Label` is an optional human note, `Holder agent` is required (only non-disabled agents appear), `Project` is optional, and `TTL (seconds)` accepts 15 to 86,400 seconds (the form starts at 600 seconds, or 10 minutes). Click `Acquire lease` to create the lock - Mission Control switches you to the `Resource leases` tab with `Active` selected and shows a green confirmation notice. Re-acquiring the same key for the same agent simply renews the existing lock. To free a lock early, click `Release` on its row (no dialog needed) and the lock badge changes to `released`.",
        "image": "/guides/leases-explained/step-6.webp",
        "imageAlt": "Terminal card listing Acquire resource lease modal fields, validation rules, and curl POST example",
        "caption": "Every field and rule in the Acquire resource lease dialog plus the matching create request.",
        "callouts": [],
        "expectedResult": "You should see the Resource leases tab selected after acquiring a lock, with a green Acquired resource lease notice."
      },
      {
        "title": "Cross-check lease counts on the Worker roster",
        "body": "The Worker roster (`/workers`) is a handy second angle on leases because it shows who is free, busy, or offline right now and refreshes automatically every 8 seconds. Each worker card displays three counts side by side - `In progress`, `Queued`, and `Leases` - above a `Current tasks` section that links to current work (or says `Agent is offline; no active work reported.` when an offline worker has nothing running), a `Last seen` line, and `Chat` and `View agent` buttons. In this screenshot all three `Leases` counters read `0`, and two cards show an in-progress task reference underneath while `In progress` also shows 1. That is a useful diagnostic pattern: task status and lease counts are separate facts. If `In progress` is higher than `Leases`, check `/leases` (and try `All` or `Expired` filters) to see whether leases timed out or the tasks were assigned without claiming a lease - and use `Reclaim` or `Release task` if stale work needs to return cleanly to the queue.",
        "image": "/guides/leases-explained/step-7.webp",
        "imageAlt": "Worker roster cards showing In progress, Queued and Leases counts, Current tasks, Chat and View agent buttons",
        "caption": "Worker roster cards show Leases next to In progress and Queued counts for a quick cross-check.",
        "callouts": [],
        "expectedResult": "You should see Leases counts on each worker card and can use View agent or Chat to inspect or message that worker."
      }
    ],
    "faq": [
      {
        "q": "What is the difference between Release task and Reclaim?",
        "a": "Both mark the lease as released and return an in_progress task back to queued. Release task ends the lease directly from the row without a confirmation dialog. Reclaim is the operator force-release action: it opens a \"Reclaim this task lease?\" confirmation dialog and records a lease.reclaimed audit event when confirmed. Use Reclaim when a holder is stuck or unresponsive."
      },
      {
        "q": "If a lease expires, is the task lost or assigned to nobody?",
        "a": "No. When the backend lease sweep expires a task lease and the task is still in_progress under that same agent with no other active lease, it sets the task status back to queued while keeping assignee_agent_id. That means the task stays assigned for retry and can be picked up again cleanly."
      },
      {
        "q": "Why does the countdown on my screen change before the 8-second refresh?",
        "a": "Countdown clocks tick locally every second from each lease's expires_at timestamp, with an estimated server-minus-client clock offset applied so the timer matches server time closely. The lease list itself refreshes silently in the background every 8 seconds (or immediately when you click Refresh or after a lease action)."
      },
      {
        "q": "Can two agents hold a resource lease on the same key?",
        "a": "No. Resource leases are exclusive named locks: another agent cannot acquire the same resource_key until the current lock is released or its TTL expires. If the same agent requests the same key again while its lock is still active, Mission Control renews the existing lock instead of creating a conflicting one."
      }
    ],
    "relatedSlugs": [
      "task-queue-and-claiming",
      "workers-and-agent-roster",
      "sessions-output-and-follow-ups",
      "live-fleet-monitoring"
    ]
  },
  {
    "slug": "fleet-office-visual-map",
    "category": "Agents & fleet",
    "title": "Navigate your fleet visually with Fleet Office",
    "audience": "beginner",
    "summary": "Use the Fleet Office page (/office) to see which project rooms your agents sit in, read each desk's current task and status at a glance, filter by project or status, and jump into chat or live monitoring.",
    "keywords": [
      "fleet office",
      "office",
      "rooms",
      "visual map",
      "agent map",
      "project rooms",
      "general floor",
      "agent desk",
      "current task",
      "message agent",
      "open live",
      "fleet visual",
      "agent rooms",
      "office filters",
      "status filter",
      "project filter",
      "where agents work",
      "team layout",
      "office refresh"
    ],
    "readingMinutes": 6,
    "prerequisites": [
      "You can sign in to your self-hosted Mission Control web panel.",
      "At least one agent registered (or ready to connect via the Connect agent link)."
    ],
    "routesCovered": [
      "/office",
      "/live",
      "/messages",
      "/connect",
      "/tasks/[id]"
    ],
    "steps": [
      {
        "title": "Open Fleet Office and filter the rooms",
        "body": "Open `Fleet office` (`/office`, labeled `Office` in the sidebar). It is a visual workspace that groups every agent into rooms instead of showing one long table. At the top-right, `Refresh` reloads the agent list, project list, and task list on demand. Just below the header are two rows of filter pills: `PROJECT` (starting with `All`, followed by each project name such as `Security Hardening`, `Mobile App 2.0`, or `Website Launch 2027`) and `STATUS` (`All`, `Online`, `Stale`, and `Offline`). Click a project pill to show only rooms and desks tied to that project, or a status pill to show only agents with that heartbeat status; selected pills highlight in cyan. Filters apply instantly in the browser. One thing to know: Fleet Office loads data when you open it and when you click `Refresh` - it does not run a background timer on its own, so click `Refresh` to see new assignments or status changes.",
        "image": "/guides/fleet-office-visual-map/step-1.webp",
        "imageAlt": "Fleet office header with Refresh button, Project and Status filter pills, and General floor room header",
        "caption": "The Fleet office header with Refresh, Project and Status filter pills, and the General floor room.",
        "callouts": [],
        "expectedResult": "You should see the Fleet office heading, project and status filter pills, and at least one room container with an agent count badge."
      },
      {
        "title": "Understand rooms and how agents are grouped",
        "body": "A room corresponds to a project - its heading shows the project name and a badge counting the agents in it, and desks inside are sorted alphabetically by agent name. Agents that are not assigned to any project sit together in a special room called `General floor` (the 4-agent example in this screenshot). Two grouping rules from the source are worth knowing: if an agent belongs to several projects, it is placed in just one room - the project that comes first alphabetically - so you will not see duplicate desks; and rooms with no matching agents after filtering are hidden completely rather than shown as empty boxes. That is also why picking a status like `Online` can make some rooms disappear: their agents simply did not match, not that they left your fleet.",
        "image": "/guides/fleet-office-visual-map/step-2.webp",
        "imageAlt": "General floor room containing complete desk cards for Atlas Researcher, Forge Builder, and Scribe Docs",
        "caption": "The General floor room holds unassigned agents, with one desk card per agent sorted by name.",
        "callouts": [],
        "expectedResult": "You should see room containers headed by project names (or General floor) with an agent count badge and alphabetically sorted cards inside."
      },
      {
        "title": "Read an agent desk card and its Current task box",
        "body": "Each desk card represents one agent. At the top is an initials avatar with a small colored status dot (cyan when online, amber when stale, gray otherwise - and gently pulsing while the agent has an in-progress task), the agent's name, its role, and a status pill on the right such as `Never Connected` or `Offline`. Desks with a task actively `in_progress` also get a soft cyan border glow so busy desks stand out from idle ones. The darker `CURRENT TASK` box in the middle tells you what that agent is doing in three possible ways: a linked task title when a task is currently `in_progress` (for example, `Benchmark API p95 response times`), amber `2 queued` (or another count) when nothing is running yet but tasks are waiting in its queue (Atlas Researcher), or a plain status line - `Idle — ready for work` if an online agent has no work, or `Offline — runtime not running` when the agent is offline or never connected.",
        "image": "/guides/fleet-office-visual-map/step-3.webp",
        "imageAlt": "Sentinel Reviewer desk card showing reviewer role, Never Connected badge, current task text, Message and Open live buttons",
        "caption": "A complete desk card: identity, status pill, Current task box, and Message / Open live buttons.",
        "callouts": [],
        "expectedResult": "You should be able to tell from each card whether an agent is running a task, has queued work only, or is offline/idle."
      },
      {
        "title": "Steer from a desk with Message, Open live, and task links",
        "body": "The bottom of every desk card gives you two quick ways to jump in and steer: `Message` and `Open live`. Click `Message` to jump straight to the two-pane Chat page at `/messages?agent_id=<id>` with that agent already selected - ideal for asking for a status update or giving a quick note. Click `Open live` to jump to `/live` (`Live sessions`), the real-time session grid where you can watch every session's latest activity and click `Session` on an agent's card to open its full `/sessions/<id>` page with the run output console and interrupt/follow-up controls. Notice that `Open live` takes you to the Live sessions overview rather than directly to a single session. If a desk's `CURRENT TASK` box shows a task title link, clicking that title opens `/tasks/<id>` so you can read the full brief, edit details, or change the task status on the spot.",
        "image": "/guides/fleet-office-visual-map/step-4.webp",
        "imageAlt": "Live sessions page showing KPI cards, session filter box, and Atlas Researcher and Forge Builder session card headers with Session links",
        "caption": "Open live brings you to the Live sessions grid; click Session on a card there for session controls.",
        "callouts": [],
        "expectedResult": "You should land on Live sessions after clicking Open live, and on a direct chat thread after clicking Message."
      },
      {
        "title": "Follow a Message jump into a direct conversation",
        "body": "Because `Message` links include `?agent_id=<id>`, the Chat page opens with that specific agent highlighted in the left-hand list (a cyan border and background tint marks the selected row). In the list you see each agent's role, presence text, and a short preview of the latest message - `You: ...` in front of your own outgoing notes, or `No messages yet — say hello` when the thread is new. When a conversation has no messages yet, the right-hand pane welcomes you with `Start the conversation` and three quick-prompt chips: `Status report`, `What are you working on?`, and `List any blockers`. Clicking a chip does not send anything by itself - it copies that phrase into the message box at the bottom and puts your cursor there so you can edit it or press `Enter` to send. If you open `/messages` from the sidebar directly instead, the first agent in the roster is selected by default.",
        "image": "/guides/fleet-office-visual-map/step-5.webp",
        "imageAlt": "Chat page agent list with Scribe Docs highlighted and Start the conversation empty state with three quick prompt chips",
        "caption": "A Message link from a desk preselects that agent in Chat and shows quick-start prompts if chat is empty.",
        "callouts": [],
        "expectedResult": "You should see the agent you clicked highlighted in the Chat sidebar with its conversation open on the right."
      },
      {
        "title": "Handle empty rooms and connect your first agent",
        "body": "Fleet Office has two friendly empty states depending on why the canvas looks bare. If you have not registered any agents yet, the page shows `No agents in your fleet yet` with a `Connect agent` button. Clicking it opens `/connect` (`Connect an agent`), where you mint a one-time pairing code and run one command on the agent host to enroll it - the page also links to `Onboarding guide` and `Launch wizard` if you prefer a guided flow. Once enrolled, return to Fleet Office (or click `Refresh`) and the new agent gets its desk. The second empty state, `No agents match these filters`, appears when agents exist but your current filter pills hide all of them. When that happens, click `All` under `PROJECT` and `All` under `STATUS` to bring every desk back.",
        "image": "/guides/fleet-office-visual-map/step-6.webp",
        "imageAlt": "Connect an agent onboarding page with Onboarding guide, Launch wizard, Mint enrollment code, and Recent enrollment codes sections",
        "caption": "Connect agent opens /connect to mint a one-time enrollment code and bring an agent online.",
        "callouts": [],
        "expectedResult": "You should see the Connect an agent page at /connect with enrollment code options, or all rooms restored after resetting filters to All."
      }
    ],
    "faq": [
      {
        "q": "Why is an agent in General floor instead of its project room?",
        "a": "General floor holds agents that are not assigned to any project (their project list is empty). Assign the agent to a project - or adjust its project memberships - and it moves into that project's room the next time Fleet Office loads. Remember to click Refresh if you just changed assignments in another tab."
      },
      {
        "q": "Why does an agent with two projects only show up in one room?",
        "a": "By design, Fleet Office gives each agent a single desk so the map never double-counts people. When an agent belongs to multiple projects, it is placed in the room of the alphabetically first project name. Filtering by another of its projects can still find it because the filter checks its full project list."
      },
      {
        "q": "Does Fleet Office update by itself when an agent finishes a task?",
        "a": "No - Fleet Office fetches agents, projects, and tasks when you open the page and when you click Refresh, and filters are applied locally without reloading. For continuous real-time updates with live run events and token counts, click Open live on a desk to switch to Live sessions, which refreshes every 6 seconds and on SSE stream events."
      },
      {
        "q": "Why do I see \"2 queued\" instead of a task title on a card?",
        "a": "The Current task box shows a task title link only when that agent has a task whose status is in_progress. If nothing is actively running but tasks are assigned and queued, it shows the queued count in amber (like 2 queued). If neither exists, it shows Idle or Offline status text instead."
      }
    ],
    "relatedSlugs": [
      "live-fleet-monitoring",
      "operator-chat-messages",
      "sessions-output-and-follow-ups",
      "workers-and-agent-roster",
      "connect-an-agent-wizard"
    ]
  },
  {
    "slug": "standup-daily-digest",
    "category": "Team & chat",
    "title": "Read your daily fleet Standup digest",
    "audience": "beginner",
    "summary": "Read the Standup page (/standup) for a 24-hour view of agent completions, blockers, pending approvals, and model spend, filter by project, refresh numbers, and generate a written briefing.",
    "keywords": [
      "standup",
      "daily standup",
      "standup digest",
      "fleet digest",
      "daily summary",
      "24 hour summary",
      "completed tasks",
      "blockers",
      "pending approvals",
      "model cost",
      "generate briefing",
      "executive briefing",
      "run now",
      "refresh standup",
      "project filter",
      "recent highlights",
      "blockers and failures",
      "morning report",
      "agent productivity"
    ],
    "readingMinutes": 6,
    "prerequisites": [
      "You can sign in to your self-hosted Mission Control web panel with an account that can view projects and tasks."
    ],
    "routesCovered": [
      "/standup",
      "/tasks/[id]",
      "/schedules"
    ],
    "steps": [
      {
        "title": "Open Standup and pick a project scope",
        "body": "Open `Standup` (`/standup`) in the sidebar under executive operations. The page summarizes completion, blocker, approval, and model-cost activity across projects you are allowed to see. At the top-right is a project dropdown that starts on `All visible projects`, plus a `Refresh` button. Pick a specific project name in the dropdown to narrow the whole page - the five metric cards, the briefing, and both task lists all reload for that project. The digest loads when you open the page and whenever you change the project or click `Refresh`; Standup does not poll on a timer by itself, so click `Refresh` when you sit down for your morning check to pull the freshest numbers. The subtitle under `Standup` reminds you what window you are reading: `Last-24-hour completion, blocker, approval and model-cost summary across your visible projects.`",
        "image": "/guides/standup-daily-digest/step-1.webp",
        "imageAlt": "Standup header with All visible projects dropdown, Refresh button, and five summary metric cards",
        "caption": "The Standup header with project selector and Refresh above the five summary metric cards.",
        "callouts": [],
        "expectedResult": "You should see Standup open with the project dropdown on All visible projects (or your chosen project) and five KPI cards below."
      },
      {
        "title": "Read the five summary cards at a glance",
        "body": "The five stat cards across the top are your quick health check. `Completed (24h)` counts tasks marked `done` whose last update falls in the past 24 hours, with a small line noting failures in that window and tasks currently in review. `Blockers` highlights trouble - its number reflects the blocked and failed digest items, turns amber when blockers exist, and its hint line breaks down blocked versus failed counts. `Pending approvals` counts approval requests currently waiting for a human decision, with policy refusals from the last 24 hours noted underneath. `Model cost (24h)` adds up model spend from run events over the past 24 hours and shows input and output token totals below it. `Agents online` shows how many visible agents are currently online out of the total in scope, plus how many tasks are `in_progress` and `queued` right now. A useful mental shortcut: Completed and Model cost are strictly 24-hour lookbacks, while Pending approvals, Agents online, and the in-progress and queued hints describe state right now.",
        "image": "/guides/standup-daily-digest/step-2.webp",
        "imageAlt": "Terminal reference card listing each of the five Standup KPI cards and what its number and hint mean",
        "caption": "Reference card for the five Standup KPI cards, using the screenshot values as examples.",
        "callouts": [],
        "expectedResult": "You should be able to match each of the five cards on /standup to what its main number and small hint line measure."
      },
      {
        "title": "Generate a written Executive briefing",
        "body": "Below the stat cards, `Executive briefing` turns those numbers into a short readable summary. Before you click anything, the card shows a prompt telling you that `Generate briefing` summarizes completions, blockers, pending approvals, and model spend. Click the cyan `Generate briefing` button at the top-right of that card. The button shows a busy spinner while Mission Control fetches a fresh digest for your currently selected project and builds a narrative from it. When it finishes, the briefing text appears inside the card and a small badge next to the button tells you how it was written: `FlightPlan model` means a configured model polished the summary, while `Template summary` means the built-in factual template wrote it. Model polish is optional - if no model key is configured on your server or the model call fails, Mission Control automatically falls back to the template so you still get a briefing.",
        "image": "/guides/standup-daily-digest/step-3.webp",
        "imageAlt": "Executive briefing card with Generate briefing button and the headers of Recent highlights and Blockers and failures below",
        "caption": "Click Generate briefing to fill Executive briefing; Recent highlights and Blockers cards sit below.",
        "callouts": [],
        "expectedResult": "You should see briefing paragraphs inside Executive briefing and either a FlightPlan model or Template summary badge."
      },
      {
        "title": "Inspect Recent highlights and Blockers and failures",
        "body": "Two side-by-side cards beneath `Executive briefing` show you the actual work behind the numbers. `Recent highlights` lists the most recently updated tasks marked `done` (up to 8 items), each with a green `Done` status pill, a short summary line, and an `Updated` timestamp. `Blockers and failures` lists the most recently updated tasks with status `blocked` or `failed` (also up to 8 items), with an amber `Blockers and failures` count badge, amber `Blocked` pills, and red `Failed` pills. Start on the right-hand list when you have time to unblock people: in this screenshot you can immediately spot `Flaky WebSocket reconnect test` (Failed) and `Blocked on staging TLS certificate` (Blocked). Each item includes a summary line showing which sprint or project it belongs to and an `Updated` date and time. One honest nuance: these two lists show the latest matching tasks (up to 8), whereas the Completed and Model cost headline cards count the last 24 hours specifically.",
        "image": "/guides/standup-daily-digest/step-4.webp",
        "imageAlt": "Recent highlights Done task entries on the left and Blockers and failures entries with Failed and Blocked badges on the right",
        "caption": "Completed examples on the left; Failed and Blocked items needing attention on the right.",
        "callouts": [],
        "expectedResult": "You should see completed task entries with Done badges on the left and Failed or Blocked badges on blocked tasks on the right."
      },
      {
        "title": "Open a task to unblock it, then Refresh Standup",
        "body": "Every task title inside `Recent highlights` and `Blockers and failures` is a link that opens the full task detail page at `/tasks/<id>`. On that page you can read the task description and metadata, check its assignee and run consumption, inspect `Deliverables`, and use `Status & workflow` to move the task through the board lifecycle - changes there are pushed live to the board. Use `Back to board` if you want the task board, or browser back / reopen `Standup` to return to `/standup`. Because Standup does not auto-refresh on a timer, click `Refresh` on Standup after you change a task status so the `Blockers` count and `Blockers and failures` list reflect your fix. The `Pending approvals` card itself is a number display rather than a link - to review or decide pending approvals, open `Approvals` from the left sidebar.",
        "image": "/guides/standup-daily-digest/step-5.webp",
        "imageAlt": "Task detail page for Draft hero messaging and pricing FAQ showing Back to board, Live SSE, Refresh, Queued status, and Status & workflow section",
        "caption": "Clicking any task title in Standup opens its task detail page where you can update status or read details.",
        "callouts": [],
        "expectedResult": "You should see the task detail page open at /tasks/<id> with its status and workflow controls and Back to board link."
      },
      {
        "title": "Know Refresh vs Generate briefing vs Run now",
        "body": "Three buttons across Mission Control sound similar but do different jobs, and Standup itself only has the first two. `Refresh` on Standup is a read-only reload: it fetches `GET /api/mc/standup` (with `?project_id=` if you picked a project) and updates the cards and lists without calling a model or changing any tasks. `Generate briefing` posts to `/api/mc/standup/briefing` to build prose over a fresh digest, and its response includes the updated `digest` too, so generating a briefing also refreshes the on-screen numbers for that project. `Run now` does not exist on the Standup page - it lives on `/schedules` (`Schedules`) for recurring scheduled tasks. Clicking `Run now` on a schedule calls its run-now endpoint to create and queue a task from that schedule immediately, showing a `Queued task` notice. Use `Refresh` for latest numbers, `Generate briefing` for a written brief, and `Run now` only when you want a scheduled task to run right away.",
        "image": "/guides/standup-daily-digest/step-6.webp",
        "imageAlt": "Terminal card showing Standup digest and briefing API curl calls and explaining the Schedules Run now difference",
        "caption": "API equivalents for Refresh and Generate briefing plus why Run now belongs to Schedules.",
        "callouts": [],
        "expectedResult": "You should know which button to click on Standup versus Schedules and can call the matching API endpoints with a scoped token."
      }
    ],
    "faq": [
      {
        "q": "Is there a Run now button on the Standup page?",
        "a": "No - verified against the Standup source, the page provides Refresh (reloads the digest) and Generate briefing (writes the narrative summary). The Run now button is on the Schedules page and immediately queues a task from a recurring schedule; it does not regenerate the Standup digest."
      },
      {
        "q": "Why is my briefing a Template summary instead of FlightPlan model?",
        "a": "Model polish only runs when a model API key is configured on your Mission Control server. If no key is configured, or if the model request fails, the server automatically falls back to its factual template writer so you still receive a briefing - the badge simply tells you which path produced it."
      },
      {
        "q": "Does Standup update automatically while I leave it open?",
        "a": "The digest does not run on a repeating timer like Leases or Live sessions. It reloads when you first open the page, when you change the project dropdown, when you click Refresh, or when you click Generate briefing (which also updates the digest from its response)."
      },
      {
        "q": "Why does Completed (24h) show a different number than the items I count in Recent highlights?",
        "a": "Completed (24h) counts tasks marked done with a last update inside the past 24 hours, while Recent highlights shows the most recently updated done tasks (up to 8) without a strict 24-hour cutoff on the list query. If more than 8 tasks finished today, the card total can also be higher than the number of rows listed."
      }
    ],
    "relatedSlugs": [
      "approvals-human-in-the-loop",
      "operator-chat-messages",
      "fleet-office-visual-map",
      "task-detail-page-and-comments",
      "task-queue-and-claiming"
    ]
  },
  {
    "slug": "operator-chat-messages",
    "category": "Team & chat",
    "title": "Chat with agents from the Messages page",
    "audience": "beginner",
    "summary": "Use the two-pane Chat workspace on /messages to pick an agent or project conversation, send messages and directives, receive live replies without refreshing, and jump to agent profiles or Directives.",
    "keywords": [
      "messages",
      "chat with agents",
      "operator chat",
      "agent chat",
      "chat page",
      "send message",
      "send directive",
      "agent replies",
      "live push",
      "live chat",
      "two pane chat",
      "conversation list",
      "directives",
      "project chat",
      "quick prompts",
      "message composer",
      "chat refresh",
      "agent inbox",
      "mission control chat"
    ],
    "readingMinutes": 6,
    "prerequisites": [
      "You can sign in to your self-hosted Mission Control web panel.",
      "At least one agent is registered on the Agents page (empty rosters see a Connect your first agent prompt instead)."
    ],
    "routesCovered": [
      "/messages",
      "/agents/[id]",
      "/directives"
    ],
    "steps": [
      {
        "title": "Open Chat and get to know the two panes",
        "body": "Open `Chat` in the left sidebar (the page itself is at `/messages` and its heading is `Chat`, with the subtitle `Talk to your agents and see their replies in one place.`). The screen is split into two panes. On the left is the conversations sidebar with `Agents` (showing an agent count) and `Projects` tabs plus a search box labeled `Search name or role…`. On the right is the conversation pane for whichever agent you selected: its header shows an avatar, the agent name, role and presence text, a status badge, a `View agent` link, and a circular-arrow icon button labeled `Reload conversation` (hover tooltip) that reloads just this thread and its directives. Below the header is a collapsible `Directives` row with a `+ New directive` button. At the very top-right of the page, the connection pill shows `Live push` when the live event stream is connected, `Connecting` while opening it, or `Polling` if it is falling back to periodic refreshes. `New chat…` opens a dropdown to jump straight to an agent, and `Refresh agents` reloads the agent and project lists.",
        "image": "/guides/operator-chat-messages/step-1.webp",
        "imageAlt": "Chat page header with Live push pill, New chat dropdown, Refresh agents button, Agents/Projects tabs, and Scribe Docs header",
        "caption": "The Chat page header, Live push indicator, sidebar tabs and search, and conversation header controls.",
        "callouts": [],
        "expectedResult": "You should see the Chat heading, Live push (or Connecting/Polling) pill, sidebar with Agents and Projects tabs, and a selected agent conversation header."
      },
      {
        "title": "Choose an agent conversation or search the list",
        "body": "Click any agent row in the left list to open your direct thread with that agent - the selected row gets a cyan border and tint. The list sorts online agents first, then by most recent message, then by name. Each row shows a status dot, role, presence text, and a preview of the latest message: your notes start with `You: `, agent replies show their text, and empty threads say `No messages yet — say hello`. Use the `Search name or role…` box to filter by name, role, model, or description, or use the `New chat…` dropdown at the top to jump straight to someone. After clicking a row, you can also move through the list with the `↑` and `↓` arrow keys (`Home` and `End` jump to first and last, matching the `↑ ↓ to move` footer hint). When a thread is empty, the right pane shows `Start the conversation` with three quick-prompt chips: `Status report`, `What are you working on?`, and `List any blockers`. Clicking a chip copies that phrase into the draft box and focuses the cursor there without sending, so you can edit before pressing `Enter`.",
        "image": "/guides/operator-chat-messages/step-2.webp",
        "imageAlt": "Agent conversation list with Scribe Docs selected and Start the conversation empty state with quick prompt buttons",
        "caption": "Pick an agent on the left (or filter with search); empty chats offer one-click prompt starters.",
        "callouts": [],
        "expectedResult": "You should see your clicked agent highlighted and its message history (or the Start the conversation starter) shown on the right."
      },
      {
        "title": "Write and send a message in the composer",
        "body": "The composer sits at the bottom of the right-hand pane. Make sure the `Message` mode button on the left of the toolbar is selected (it highlights in cyan), then click the input box whose placeholder reads `Message <agent name>…`. Type your message - the counter at the right tracks characters out of a 4,000-character maximum and turns amber once you pass 95% of the limit. The input grows taller as you write multiple lines (up to a comfortable maximum height, after which it scrolls inside the box). Press `Enter` to send immediately, or `Shift+Enter` to insert a line break, or click the cyan `Send` button. As soon as you send, your bubble appears in the thread right away and the draft box clears. When the server confirms, a small green status line under the composer reads `Message sent to agent queue.` If sending fails - for example if your browser loses connection - Mission Control removes the temporary bubble, restores your draft text, and explains why so you can try again. Keep in mind that an offline agent will read your message the next time its runtime checks in.",
        "image": "/guides/operator-chat-messages/step-3.webp",
        "imageAlt": "Chat composer with Message and Directive toggle, Enter to send and character counter hint, input placeholder, and Send button",
        "caption": "The message composer with Message mode selected, Enter-to-send hint, and Send button.",
        "callouts": [],
        "expectedResult": "You should see your message bubble appear in the conversation above and the green Message sent to agent queue status below."
      },
      {
        "title": "See how replies arrive live without refreshing",
        "body": "When an agent replies, you normally do not have to refresh the browser at all. Two layers of updates run at the same time. First, a live SSE stream pushes new message events straight into your open thread and updates the preview snippet on the left (a live region also announces `New agent reply received.`). Second, as a safety net, the chat pane quietly re-fetches your direct thread every 6 seconds and its directives every 5 seconds - even while `Live push` is showing. If the stream drops and the pill switches to `Polling`, those background polls keep messages flowing while the client reconnects. The agent roster refreshes every 30 seconds so presence badges stay fresh. Switching conversations also updates the address bar (`?agent_id=<id>` for direct chats or `?project_id=<id>` for project threads) without a page reload, giving you a bookmarkable link to any chat. The terminal card shows how to send and read those same messages via the API.",
        "image": "/guides/operator-chat-messages/step-4.webp",
        "imageAlt": "Terminal card explaining Live push vs Polling and background poll intervals plus curl commands for chat messages API",
        "caption": "Live push plus 6-second background polling keep chats current; curl shows the matching messages API.",
        "callouts": [],
        "expectedResult": "You should understand when Live push vs Polling is active and know that agent replies appear without a manual page reload."
      },
      {
        "title": "Jump to an agent profile with View agent (and back)",
        "body": "Sometimes a chat message turns into a question about the agent itself - which model it is bound to, whether it has a token issued, or what projects it belongs to. Click `View agent` in the conversation header (next to the reload icon) to open `/agents/<id>` for that agent. The profile page starts with an `All agents` link back to the roster and the agent's name with a short description. Its top buttons include `Chat` (which links right back to `/messages?agent_id=<id>` for this exact agent, making a smooth round trip), `Refresh`, `Edit`, and `Delete`, followed by status badges such as `Never Connected` and the agent's role. Below that, `Profile & binding` shows how the agent is identified and which model provider and model ID it calls, along with creation and last-seen timestamps, token suffix status, scopes, and assigned projects. When you are ready to continue the conversation, click `Chat` and you are back in the same thread.",
        "image": "/guides/operator-chat-messages/step-5.webp",
        "imageAlt": "Agent profile page for Atlas Researcher with All agents link, Chat, Refresh, Edit and Delete buttons, status badges, and Profile & binding card",
        "caption": "View agent opens the agent profile; its cyan Chat button brings you back to this direct thread.",
        "callouts": [],
        "expectedResult": "You should land on the agent detail page at /agents/<id> and can click Chat there to return to /messages with that agent selected."
      },
      {
        "title": "Send formal Directives and track them on the Directives page",
        "body": "A `Message` is conversational; a `Directive` is a formal instruction the agent must acknowledge and execute. Click `Directive` in the composer toolbar: the submit button changes to `Send directive` and the placeholder explains the agent will acknowledge and execute. Sending posts to `/api/mc/directives` and shows `Directive sent — agent will acknowledge and execute.` It also appears in the collapsible `Directives` strip at the top of the chat pane (use `+ New directive` there to start a draft). For a fleet-wide view, open `Directives` (`/directives`) from the sidebar. It has `Issue directive` and `Refresh` buttons, a live-update badge, status tabs `Pending`, `Acknowledged`, `Completed`, and `All` with counts, and `All agents` filter control. Pending items are ordered oldest-waiting first; when the filtered list is empty and your status tab has no matches, Mission Control shows an empty-state message such as `Nothing waiting on agents` (below the toolbar cards shown in this screenshot). The `Projects` tab on Chat instead opens shared project threads labeled `Post to project thread`.",
        "image": "/guides/operator-chat-messages/step-6.webp",
        "imageAlt": "Directives page header with Issue directive, Refresh, Live updates connected indicator, Pending/Acknowledged/Completed/All tabs, All agents filter, and Search directives field",
        "caption": "The Directives page tracks which formal instructions agents have acknowledged or completed.",
        "callouts": [],
        "expectedResult": "You should see the Directives tabs and agent filter pills, and issued directives moving from Pending toward Acknowledged or Completed."
      }
    ],
    "faq": [
      {
        "q": "Do I need to refresh the browser to see an agent's reply?",
        "a": "No. When Live push (SSE) is connected, message events arrive immediately and are added to the open thread. On top of that, the page also polls the open thread every 6 seconds, directives every 5 seconds, and the agent roster every 30 seconds as an automatic fallback. You only need Reload conversation or Refresh agents if something looks stale."
      },
      {
        "q": "What is the difference between a Message and a Directive?",
        "a": "Message posts a normal chat entry to the agent's message queue (button label Send). Directive creates a tracked instruction record via the directives API (button label Send directive) that the agent is expected to acknowledge and execute, and it appears both in the chat pane Directives strip and on the /directives page."
      },
      {
        "q": "What happens if I click a quick prompt like \"Status report\"?",
        "a": "Clicking a quick prompt chip only copies that text into the composer box and focuses the cursor there (switching you back to Message mode if you were in Directive mode). Nothing is sent until you press Enter or click Send, so you can add extra details first."
      },
      {
        "q": "Can I share a link that opens a specific agent or project chat?",
        "a": "Yes. Selecting a conversation updates the URL to /messages?agent_id=<id> for a direct agent chat or /messages?project_id=<id> for a project thread. Opening one of those links directly selects that conversation on load. Links from Fleet Office Message buttons and the session page Full chat thread link use this exact format."
      }
    ],
    "relatedSlugs": [
      "fleet-office-visual-map",
      "sessions-output-and-follow-ups",
      "standup-daily-digest",
      "agent-detail-and-token-safety",
      "approvals-human-in-the-loop"
    ]
  },
  {
    "slug": "directives-triage-and-lifecycle",
    "category": "Team & chat",
    "title": "Send directives and track them to completion",
    "audience": "beginner",
    "summary": "Issue clear directives from the Directives page or Chat, triage what is waiting on each agent, and follow every instruction from pending to acknowledged to completed with a recorded result.",
    "keywords": [
      "directives",
      "send directive",
      "issue directive",
      "pending directives",
      "acknowledge",
      "mark complete",
      "directive lifecycle",
      "triage directives",
      "agent instructions",
      "directive result",
      "operator control",
      "live updates directives"
    ],
    "readingMinutes": 6,
    "prerequisites": [
      "You are signed in to Mission Control as a human operator.",
      "At least one agent is registered in the workspace (Agents page)."
    ],
    "routesCovered": [
      "/directives",
      "/messages",
      "/audit",
      "/agents"
    ],
    "steps": [
      {
        "title": "Open Directives and read the triage controls",
        "body": "Open Directives in the left sidebar to visit /directives. The header gives you two buttons: Refresh to reload immediately, and Issue directive to send a new instruction. Below the title, the radio indicator shows Live updates connected when the event stream is active; if the stream drops, the page falls back to Polling for updates and checks again every 10 seconds (versus every 30 seconds while live). Use the status tabs to switch between Pending, Acknowledged, Completed and All — each pill shows its own count. Narrow a busy queue with the agent dropdown (All agents by default) or type words from the instruction into the search box.",
        "image": "/guides/directives-triage-and-lifecycle/step-1.webp",
        "imageAlt": "Directives header with Refresh and Issue directive buttons, live indicator, status tabs and filters",
        "caption": "The Directives page combines live updates, four status tabs, an agent filter and text search in one queue.",
        "callouts": [],
        "expectedResult": "You should see the Directives heading, an Issue directive button and status count tabs."
      },
      {
        "title": "Issue a directive with a clear definition of done",
        "body": "Click Issue directive (top right or inside the empty state) to open the modal. Choose a required Agent, optionally pick a Project (or leave No specific project), and write the instruction in the Directive box, which holds up to 8,000 characters and nudges you to be specific about the expected outcome. A strong directive names three things: the goal, the boundaries (what not to touch yet) and what to report back. For example, ask for root-cause findings before any fix instead of a vague \"look at the deploy\". Click Issue directive to submit (Cancel closes without sending). The new card starts as pending and the page switches to the Pending tab with a \"Directive issued.\" notice. If no agents exist yet, the button is disabled and you are pointed to Connect an agent first. The terminal example uses port 4210 from a test instance; a default make dev or Docker Compose API listens on port 4100.",
        "image": "/guides/directives-triage-and-lifecycle/step-2.webp",
        "imageAlt": "Terminal card showing the REST call equivalent to the Issue directive form fields",
        "caption": "The Issue directive modal fields map directly to agent_id, project_id and body in the create API.",
        "callouts": [],
        "expectedResult": "You should see your new directive in the Pending list (ordered oldest-waiting first) after submitting."
      },
      {
        "title": "Triage pending work oldest-waiting first",
        "body": "Pending directives are sorted oldest-waiting first, so the agent that has waited longest is always on top. Each pending card carries an amber Pending badge, a live wait label such as waiting <1m or waiting 5m, the agent name and an optional project link. Click the directive text or chevron to expand the full instruction and timestamps. In this capture the Pending tab is empty, so the panel shows \"Nothing waiting on agents\" — that message is normal and means no issued instruction is still unacknowledged. If you see \"No directives match these filters\" instead, use Clear filters to reset the status tab, agent and search at once.",
        "image": "/guides/directives-triage-and-lifecycle/step-3.webp",
        "imageAlt": "Empty pending directives state reading Nothing waiting on agents with an Issue directive button",
        "caption": "An empty Pending queue shows Nothing waiting on agents; unacknowledged items appear here by wait time.",
        "callouts": [],
        "expectedResult": "You should see pending cards ordered by longest wait, or Nothing waiting on agents when none exist."
      },
      {
        "title": "Move directives through acknowledged to completed",
        "body": "The lifecycle runs pending -> acknowledged -> completed. An agent that picks up the instruction (or you, when triaging manually) can click Acknowledge on a pending card, which moves it to the Acknowledged tab and records an acknowledged timestamp. Both pending and acknowledged cards also show Complete: clicking it opens the Complete directive dialog with an optional Result box and a Mark complete button. Use Result to summarize what happened — up to 20,000 characters — because expanding a completed card shows that Result (or \"No result recorded yet.\" if left blank). On the All tab, cards sort pending first, then acknowledged oldest first, then completed most recently finished first. Via the API, agent tokens can only acknowledge or complete directives addressed to themselves; there is no delete button, so completing with a short note is how you close stale instructions.",
        "image": "/guides/directives-triage-and-lifecycle/step-4.webp",
        "imageAlt": "Terminal card showing REST calls to acknowledge and complete a directive with a result",
        "caption": "Acknowledge and Complete actions update the directive status and timestamps and write audit events.",
        "callouts": [],
        "expectedResult": "You should see acknowledged items leave Pending and completed items appear under Completed."
      },
      {
        "title": "Issue and follow directives from Chat",
        "body": "You can also send directives without leaving a conversation. Open Chat (/messages), pick the agent in the left list, and look for the Directives strip above the conversation. Its New directive button switches the composer into Directive mode for that agent; type your instruction and click Send directive. The strip collapses to a count and expands to show recent directives with their current status badge, so you can watch an agent move from pending to acknowledged without switching pages. Use /directives afterward to review results across every agent together. Every creation, acknowledgment and completion is also logged on the Audit log page (/audit) as directive.created, directive.acknowledged or directive.completed for later accountability.",
        "image": "/guides/directives-triage-and-lifecycle/step-5.webp",
        "imageAlt": "Chat page sidebar and Directives strip with New directive button above an agent conversation",
        "caption": "Chat includes a Directives strip with a New directive shortcut for the selected agent.",
        "callouts": [],
        "expectedResult": "You should see a New directive button and directive status badges inside Chat."
      }
    ],
    "faq": [
      {
        "q": "What is the difference between a directive and a task?",
        "a": "A directive is a direct operator instruction sent to one specific agent with a lightweight pending, acknowledged and completed lifecycle. A task belongs to a project board and tracks assignees, statuses and run usage. Use directives for direct nudges and instructions, and tasks for board-tracked deliverables."
      },
      {
        "q": "Why did the Acknowledge button disappear from a card?",
        "a": "Acknowledge is only shown on pending cards. Once a directive is acknowledged (or completed), the Acknowledge button is replaced by the remaining lifecycle actions — acknowledged cards show Complete, and completed cards show neither."
      },
      {
        "q": "Can I cancel or delete a directive I sent by mistake?",
        "a": "The Directives page has no cancel or delete button. To close an instruction cleanly, click Complete, open the Complete directive dialog, and write a short Result such as \"Superseded — do not execute this instruction\" before clicking Mark complete."
      },
      {
        "q": "Why do I see Polling for updates instead of Live updates connected?",
        "a": "The page automatically falls back to polling when the live event stream is not connected yet. It still refreshes the queue every 10 seconds, so new directives and status changes arrive shortly; you can always click Refresh for an instant update."
      }
    ],
    "relatedSlugs": [
      "coordinator-delegation",
      "operator-chat-messages",
      "workers-and-agent-roster",
      "live-fleet-monitoring"
    ]
  },
  {
    "slug": "coordinator-delegation",
    "category": "Team & chat",
    "title": "Delegate bigger goals from the Coordinator page",
    "audience": "beginner",
    "summary": "Use the Coordinator console to read fleet workload, write clear delegation goals in the Delegate a task form, inspect queued tasks on the board and connect an external coordinator agent.",
    "keywords": [
      "coordinator",
      "delegate task",
      "delegate a task",
      "delegate to queue",
      "coordinator console",
      "agent workload",
      "task instructions",
      "unassigned task",
      "coordinator mcp",
      "fleet briefing",
      "queued task",
      "delegation goal"
    ],
    "readingMinutes": 6,
    "prerequisites": [
      "You are signed in to Mission Control as a human operator.",
      "At least one project and one registered agent exist in the workspace."
    ],
    "routesCovered": [
      "/coordinator",
      "/board",
      "/tasks/[id]",
      "/agents",
      "/messages",
      "/approvals",
      "/settings/coordinator-integrations",
      "/settings/mcp"
    ],
    "steps": [
      {
        "title": "Read the Coordinator console briefing",
        "body": "Open Coordinator in the left sidebar to visit /coordinator. The page is titled Coordinator console and describes itself as a deterministic briefing plus explicit delegation — the line \"No hidden autonomous execution\" is a promise that nothing runs on its own behind your back. Four clickable summary cards sit under the header. Open work counts tasks that are queued, active or blocked and links to the board. Fleet shows enabled agents plus how many are online and links to Agents. Needs approval counts pending human decisions and links to Approvals. Blocked counts blocked tasks and links to the board. Use Refresh to reload all panels, or Connect coordinator at top right when you want to wire up an external coordinator client.",
        "image": "/guides/coordinator-delegation/step-1.webp",
        "imageAlt": "Coordinator console header with Connect coordinator, Refresh and four summary cards",
        "caption": "Four summary cards on /coordinator link straight to the board, agents roster and approvals queue.",
        "callouts": [],
        "expectedResult": "You should see the Coordinator console heading and four summary cards with live counts."
      },
      {
        "title": "Check Agent workload before delegating",
        "body": "Before handing out a bigger goal, glance at the Agent workload card on the left. It lists every registered agent with its role and online status badge alongside four count columns: Open, Active, Blocked and Done. Open combines queued, in_progress and blocked work, and rows are sorted with the busiest agents (most open tasks) first. In this capture all four agents — Forge Builder, Atlas Researcher, Scribe Docs and Sentinel Reviewer — show Never Connected, which means none of their runtimes are currently linked even though they already hold assigned work. Click an agent name to open its profile page and check its setup, or use Manage fleet to open the full Agents roster.",
        "image": "/guides/coordinator-delegation/step-2.webp",
        "imageAlt": "Complete Agent workload table with status badges and Open, Active, Blocked and Done counts",
        "caption": "Agent workload ranks agents by open work so you can avoid piling more onto an overloaded or offline agent.",
        "callouts": [],
        "expectedResult": "You should see each agent's status and open task counts in the Agent workload table."
      },
      {
        "title": "Choose Project and Assignee in Delegate a task",
        "body": "The Delegate a task card sits in the right-hand column of the console. Its subtitle is worth reading once: \"Creates a normal queued task. The selected agent can claim it through REST or MCP.\" Start with Project (marked with an asterisk for required), which defaults to your first project — Security Hardening in this capture. Next is Assignee (optional): the dropdown lists each non-disabled agent as Name · role (for example Scribe Docs · docs). On page load the console preselects a non-disabled agent whose role is coordinator if one exists, otherwise the first non-disabled agent. If you want any capable worker to be able to pick the job up instead of one named agent, switch the dropdown to Unassigned — the helper line under the box reads \"Leave unassigned to let any capable worker claim it.\"",
        "image": "/guides/coordinator-delegation/step-3.webp",
        "imageAlt": "Delegate a task card top with Project dropdown and Assignee dropdown plus unassigned hint",
        "caption": "Project is required; Assignee is optional and can be set to Unassigned for open claiming.",
        "callouts": [],
        "expectedResult": "You should see a selected Project and either an agent name or Unassigned in Assignee."
      },
      {
        "title": "Write a clear goal in Task title and Instructions",
        "body": "Task title is required and holds up to 300 characters — keep it to one concrete outcome, like \"Audit checkout API error handling and open a prioritized fix plan\" rather than a vague label. Instructions is optional and allows up to 4,000 characters; this is where you turn a bigger goal into something an agent can actually execute without guessing. State the background context, the boundaries (what files, environments or actions are off-limits) and the exact expected result or proof of completion. Click Delegate to queue below the form (the button sits below the field crop in this capture) — it stays disabled until both Project and a non-blank title are present. The form creates one normal queued task per submission, so for a multi-part goal either submit focused tasks in batches or delegate a planning milestone first.",
        "image": "/guides/coordinator-delegation/step-4.webp",
        "imageAlt": "Task title input and Instructions textarea fields in the Delegate a task form",
        "caption": "Write the outcome in Task title and put context, constraints and definition of done in Instructions.",
        "callouts": [],
        "expectedResult": "You should see Delegate to queue become enabled once Project is selected and you enter a non-blank Task title."
      },
      {
        "title": "Inspect the queued task on the Task board",
        "body": "After you submit, the console shows \"Task delegated to the agent queue.\", clears Task title and Instructions, keeps Project and Assignee for your next entry, and reloads its data so Open work and Agent workload include the new task. Click the Open work summary card to jump straight to /board (or open Task board in the sidebar). New delegations land in the Queued column — shown here with a card that displays its short ID, priority badge, title, description snippet, project name, assignee and a Move button. Use the board search box and project filter at the top to find your exact task quickly. Remember that delegating does not force a run: the assignee claims the task when its runtime connects and polls for work.",
        "image": "/guides/coordinator-delegation/step-5.webp",
        "imageAlt": "Task board Queued column header and a complete queued task card with priority, project and assignee",
        "caption": "Delegated tasks appear as Queued cards on the Task board ready for an agent to claim.",
        "callouts": [],
        "expectedResult": "You should find your delegated task card under the Queued column on /board."
      },
      {
        "title": "Track status and consumption on the task detail page",
        "body": "Click a task card on the board to open its task detail page. The Status & workflow card shows all seven board states in one row — queued, in progress, review, blocked, done, failed and cancelled — and updates live over SSE when the agent moves the task. Beneath the buttons, a summary strip lists TASK ID, PROJECT, ASSIGNEE and RUN CONSUMPTION (input and output tokens plus cost). Further down the page, the Run event timeline records progress, status, output, usage and errors published by the runtime; a freshly delegated task that nobody has claimed yet shows zero events, and Task details lets an operator edit the brief, result or assignee. Checking status here is the quickest way to tell queued work apart from work an agent has actually picked up.",
        "image": "/guides/coordinator-delegation/step-6.webp",
        "imageAlt": "Task Status & workflow card with seven status buttons and Task ID, Project, Assignee and Run consumption",
        "caption": "The Status & workflow card tracks board state, assignee and token or cost consumption for each task.",
        "callouts": [],
        "expectedResult": "You should see the seven status buttons and the task metadata strip including Run consumption."
      },
      {
        "title": "Connect an external coordinator for multi-task goals",
        "body": "For bigger goals that need an agent to break work down and delegate to other agents through MCP, click Connect coordinator in the console header (or the ChatGPT Secure MCP Tunnel link in the Coordinator agent MCP card). The setup card walks you through three essentials. First, open Agents and create an agent whose role is exactly coordinator — that exact role unlocks coordinator-only MCP tools. Second, issue a dedicated token with only the scopes you intend to use: tasks:read, tasks:write, messages:read and messages:write (the console card highlights tasks:read, tasks:write and messages:write). Third, store that token safely in the host secret manager — it is shown once, and you should never put it in chat messages, URLs, source control or screenshots. The card also shows the authenticated MCP endpoint URL (the capture uses test-instance port 4210; a default local API uses port 4100), and Test local MCP checks your browser session against it without proving an external tunnel is connected.",
        "image": "/guides/coordinator-delegation/step-7.webp",
        "imageAlt": "Prepare Mission Control access card listing coordinator role, token scopes and authenticated MCP endpoint",
        "caption": "Prepare Mission Control access explains the coordinator role, least-privilege scopes and local MCP endpoint.",
        "callouts": [],
        "expectedResult": "You should see the three-step coordinator role and token instructions and the MCP endpoint URL."
      }
    ],
    "faq": [
      {
        "q": "Does Delegate to queue automatically run the agent right away?",
        "a": "No. Delegate to queue creates a normal task with status queued. The selected agent (or any capable worker when Unassigned) claims it through REST or MCP when its runtime is connected and polling for work."
      },
      {
        "q": "Can I leave the Assignee empty?",
        "a": "Yes. Assignee is optional — choose Unassigned in the dropdown. Note that the page preselects a default non-disabled agent when it loads, so you must explicitly switch to Unassigned if you want open claiming."
      },
      {
        "q": "Why did my delegated task not appear in Open work or workload counts?",
        "a": "Click Refresh on the Coordinator console. After submitting, the page reloads automatically, but a manual Refresh re-fetches tasks, agents, approvals and messages together. Also check that you are looking at the same project filter on the board."
      },
      {
        "q": "How is delegating here different from issuing a directive?",
        "a": "Delegation on /coordinator creates a project task on the board with a queued status and optional instructions. A directive on /directives is a direct prioritized message to a specific agent with its own pending, acknowledged and completed tracking."
      }
    ],
    "relatedSlugs": [
      "directives-triage-and-lifecycle",
      "task-queue-and-claiming",
      "kanban-board-drag-and-statuses",
      "operator-chat-messages",
      "workers-and-agent-roster"
    ]
  },
  {
    "slug": "approvals-human-in-the-loop",
    "category": "Approvals & governance",
    "title": "Approve or reject agent requests safely",
    "audience": "beginner",
    "summary": "Review pending human-in-the-loop requests on /approvals, read their context and metadata, write useful decision notes, and handle cancel, expiry and audit records safely.",
    "keywords": [
      "approvals",
      "approve request",
      "reject request",
      "human in the loop",
      "decision note",
      "request approval",
      "cancel approval",
      "approval expiry",
      "pending approvals",
      "agent permission",
      "decision history",
      "governance"
    ],
    "readingMinutes": 6,
    "prerequisites": [
      "You are signed in to Mission Control with a human operator account.",
      "Agents have requested at least one approval, or you plan to request one yourself."
    ],
    "routesCovered": [
      "/approvals",
      "/approvals/history",
      "/audit",
      "/projects/[id]"
    ],
    "steps": [
      {
        "title": "Open Approvals and find what is waiting",
        "body": "Open Approvals in the left sidebar to visit /approvals. The page header describes its job plainly: requests from agents and operators that need a human decision, with every decision recorded in the audit log. Above the list, six status tabs show counts for Pending, Approved, Rejected, Expired, Cancelled and All — you land on Pending by default. In this capture there are 2 Pending, 1 Approved, 1 Rejected and 4 All. Click Refresh to reload at any time, Decision history to jump to past outcomes, or Request approval to create a request yourself. When you load or refresh the page, Mission Control also runs a background lifecycle sweep so requests that already passed their expiry time or whose linked task closed do not linger as Pending.",
        "image": "/guides/approvals-human-in-the-loop/step-1.webp",
        "imageAlt": "Approvals page header with Decision history, Refresh and Request approval buttons above six status tabs",
        "caption": "The Approvals queue separates Pending work from Approved, Rejected, Expired, Cancelled and All tabs.",
        "callouts": [],
        "expectedResult": "You should see the Approvals heading and status tabs with Pending selected by default."
      },
      {
        "title": "Read the context and metadata before deciding",
        "body": "Each pending card shows its title, a Pending badge and its description — in this example an agent or operator is asking to \"Rotate gateway signing key\" or \"Deploy staging environment for Website Launch\". On the right of every pending card are four buttons: Approve, Reject, Cancel and Expiry. Along the bottom metadata strip, check Requested by (who submitted the request), Created (how long ago, with the exact timestamp on hover), and, when present, Project and Task links, Expires and any Decided details. Read carefully before clicking: approving tells the requester it may proceed, so make sure the scope of what you are approving matches what is written. If a card links to a task or project, follow that link in a new tab to check logs, diffs or current status before you commit.",
        "image": "/guides/approvals-human-in-the-loop/step-2.webp",
        "imageAlt": "Two pending approval cards with Approve, Reject, Cancel and Expiry buttons and requester metadata",
        "caption": "Every pending card exposes its description, requester, age and the four available lifecycle actions.",
        "callouts": [],
        "expectedResult": "You should see Approve, Reject, Cancel and Expiry buttons on each pending card."
      },
      {
        "title": "Create a clear request with Request approval",
        "body": "The same flow is what an agent or teammate fills in when asking you to approve something — you can also use it yourself to put a risky change on record. Click Request approval to open the modal of the same name. Title is required (up to 160 characters; the placeholder suggests \"Approve production deploy\") — write a specific action so approvers know what they are signing off on. Description is optional but is your chance to explain what exactly will change and what happens next, up to 4,000 characters; its helper text reminds you \"Context the approver needs to make a decision.\" Project and Task are optional: picking a Project first enables the Task dropdown, which otherwise has the hint \"Choose a project first.\" Click Submit request (or Cancel to back out). The new request lands under the Pending tab with an `Approval “<title>” requested.` notice.",
        "image": "/guides/approvals-human-in-the-loop/step-3.webp",
        "imageAlt": "Request approval modal with Title, Description, Project and Task fields and Submit request button",
        "caption": "The Request approval form links a human-readable request to an optional project and task.",
        "callouts": [],
        "expectedResult": "You should see the Request approval modal, and submitting with a non-blank Title adds the request under Pending."
      },
      {
        "title": "Approve or reject with a short, useful decision note",
        "body": "Clicking Approve or Reject on a card opens a confirmation dialog titled with the request name. You will see a Request context box with the original description when one was provided, plus a note field labeled Approval note (when approving) or Reason for rejection (when rejecting). Notes are optional in the dialog — up to 2,000 characters — but writing one sentence of reasoning makes future audits much easier. Click Approve request or Reject request in the dialog footer to save (Cancel or Escape closes it without deciding). Only signed-in human users can submit decisions; agent API tokens cannot call the decide endpoint, which prevents an agent from approving its own request. Once saved, the card moves out of the Pending tab into Approved or Rejected and displays your Decision note on the card. The terminal example uses test-instance port 4210; a default local API listens on port 4100.",
        "image": "/guides/approvals-human-in-the-loop/step-4.webp",
        "imageAlt": "Terminal card showing the decide API call with approve and reject decision and note payloads",
        "caption": "The confirmation dialog submits decision (approve or reject) plus an optional note to the server.",
        "callouts": [],
        "expectedResult": "You should see the decided request leave the Pending tab with your Decision note attached."
      },
      {
        "title": "Verify outcomes in the append-only audit log",
        "body": "When two people might act on the same queue, or you need proof of who approved what, cross-check the Audit log. Mission Control writes an append-only event for every approval requested and every decision — in the capture below you can see approval.rejected, approval.requested and approval.approved rows side by side, each with a Time, Actor type and ID, Target approval ID and a human-readable Summary naming the request title. Every decision on /approvals is written by a signed-in user and stamped with your user name on the approval record. Open Audit log (/audit) and enter approval.approved, approval.rejected, approval.requested or approval.cancelled into the Action filter, then click Apply to filter (filters are drafts until you click Apply). If someone else decided a request before you, your submit returns a conflict and the page reloads to show the current state.",
        "image": "/guides/approvals-human-in-the-loop/step-5.webp",
        "imageAlt": "Audit log table rows showing approval.rejected, approval.requested and approval.approved events with actors",
        "caption": "Append-only audit rows preserve the decision action, acting user, approval target and summary.",
        "callouts": [],
        "expectedResult": "You should see approval.approved or approval.rejected events matching your recent decisions."
      },
      {
        "title": "Use Cancel or Expiry for requests that should not be decided",
        "body": "Not every pending request should be approved or rejected. Cancel withdraws the request entirely: click Cancel on the card, optionally enter a Cancel reason (up to 500 characters), and confirm with Cancel approval — or click Keep request to back out safely. A cancelled request can never be approved or rejected later. Expiry sets a time limit instead: click Expiry, enter Time to live (minutes) as a whole number between 1 and 43200 (30 days, default 60) and click Set expiry. The item stays pending until time runs out or its linked task closes (done, failed or cancelled), after which the automatic sweep marks it Expired — with \"Linked task closed\" as the note for closed tasks. Expired and cancelled items leave the Pending count and are easy to find under the Expired or Cancelled tabs and on the Decision history page (/approvals/history).",
        "image": "/guides/approvals-human-in-the-loop/step-6.webp",
        "imageAlt": "Decision history page header with Back to Approvals, Export CSV and outcome tabs including Expired and Cancelled",
        "caption": "Cancelled and expired requests move out of Pending into their own tabs and into Decision history.",
        "callouts": [],
        "expectedResult": "You should find cancelled or expired requests under their matching outcome tabs and in Decision history."
      }
    ],
    "faq": [
      {
        "q": "What is the difference between Reject and Cancel on an approval?",
        "a": "Reject is a human decision that the requested action should not happen, recorded under Rejected with your rejection note. Cancel withdraws the request from consideration (for example because it is superseded) and records it under Cancelled with a cancel reason. Neither allows the requester to proceed on that approval."
      },
      {
        "q": "Can an agent approve its own request via the API?",
        "a": "No. The decide endpoint requires a human user session token, so agent bearer tokens cannot approve or reject approvals. Agents can create and list requests they are allowed to see, but a human has to make the call."
      },
      {
        "q": "Why did a pending request disappear without me clicking anything?",
        "a": "Page loads and refreshes run an automatic sweep. Requests whose TTL expiry has passed are marked Expired, and pending requests whose linked task has closed (done, failed or cancelled) are also closed out as Expired with the note \"Linked task closed\". Check the Expired tab or Decision history to find them."
      },
      {
        "q": "Do I have to write a decision note when approving or rejecting?",
        "a": "The dialog labels both notes as optional and will save without one. That said, a short reason — such as why a rejection happened or what conditions an approval depends on — is stored directly on the approval and shown on its card and history record."
      }
    ],
    "relatedSlugs": [
      "approvals-history-and-export",
      "reviews-completion-receipts",
      "refusals-why-agents-say-no",
      "audit-log-forensics"
    ]
  },
  {
    "slug": "approvals-history-and-export",
    "category": "Approvals & governance",
    "title": "Review decision history and export approval records",
    "audience": "beginner",
    "summary": "Filter past approvals by outcome and project on /approvals/history, understand every field on a decision record, and export audit-ready CSV files.",
    "keywords": [
      "decision history",
      "approval history",
      "export csv",
      "approval export",
      "approved rejected expired cancelled",
      "audit trail",
      "decision note",
      "approval filters",
      "csv columns",
      "approval records",
      "approvals history"
    ],
    "readingMinutes": 5,
    "prerequisites": [
      "You are signed in to Mission Control with a human user account.",
      "At least one approval has been approved, rejected, expired or cancelled."
    ],
    "routesCovered": [
      "/approvals/history",
      "/approvals",
      "/audit",
      "/projects/[id]"
    ],
    "steps": [
      {
        "title": "Open Decision history and know what appears here",
        "body": "From the Approvals page click Decision history in the header, or go straight to /approvals/history. This page only lists approvals whose final status is Approved, Rejected, Expired or Cancelled — anything still waiting on a person stays on the Pending list back on /approvals. The header gives you three tools: Back to Approvals returns to the live queue, Refresh reloads the history, and Export CSV downloads your current results. Before serving history, the backend runs its lifecycle sweep on every request, so past-due or closed-task requests are moved into their terminal states first. Records are ordered with the most recent decision first (using the decision time, or creation time if no decision timestamp exists).",
        "image": "/guides/approvals-history-and-export/step-1.webp",
        "imageAlt": "Decision history header with Back to Approvals, Refresh, Export CSV, outcome tabs and project filter",
        "caption": "Decision history collects terminal approval outcomes with Back to Approvals, Refresh and Export CSV actions.",
        "callouts": [],
        "expectedResult": "You should see the Decision history heading and outcome tabs above the record list."
      },
      {
        "title": "Filter by outcome and project",
        "body": "Use the rounded outcome tabs — All outcomes, Approved, Rejected, Expired and Cancelled — to narrow by result. All outcomes is the default and shows every finished decision together. Beside the tabs on the right, the project dropdown starts at All projects; pick a specific project (such as Security Hardening, Mobile App 2.0 or Website Launch 2027) to see only approvals tied to it. Changing either filter fetches fresh results and updates the \"Showing N records\" line just above the list — in this capture it reads \"Showing 2 records\". If a combination has no matches, you will see \"No approvals in this view\" with a Show all outcomes button that resets both the outcome and the project filter in one click. Behind the scenes the page requests all matching pages (batches of 500 up to 40 pages) and removes duplicates by ID so large exports are not silently cut off at the default page size. The terminal example uses test-instance port 4210; a default local API listens on port 4100.",
        "image": "/guides/approvals-history-and-export/step-2.webp",
        "imageAlt": "Terminal card showing the history API query with status filter and pagination parameters",
        "caption": "Each filter selection maps to status and project_id query parameters on the history endpoint.",
        "callouts": [],
        "expectedResult": "You should see the record list and Showing N records count update when you switch filters."
      },
      {
        "title": "Read a rejected record and its metadata",
        "body": "Each history card packs the full story of one request. At the top left is the original title and a colored status pill (Rejected is rose-toned; Approved is accent-colored, Expired amber and Cancelled neutral). Under the title is the original request description. At the top right you get the decision date and time (formatted local time, falling back to creation time when needed) and, below it, the name of the user or actor recorded in decided_by — here \"Alex Rivera\". The middle metadata row shows \"Requested by:\" and, when set on the request, a clickable Project link, a shortened Task ID and \"Expiry set:\" with the expiry timestamp. Finally, the boxed area labeled Decision note shows the note the approver wrote (or the recorded reason for non-approval outcomes).",
        "image": "/guides/approvals-history-and-export/step-3.webp",
        "imageAlt": "Rejected history record card with description, decision date and actor, requested-by metadata and Decision note box",
        "caption": "A rejected card combines the request details, deciding actor, timestamps and Decision note in one place.",
        "callouts": [],
        "expectedResult": "You should see the outcome badge, decision timestamp, actor name and Decision note on the card."
      },
      {
        "title": "Compare approved, expired and cancelled record layouts",
        "body": "Cards share one layout so scanning a mixed audit trail stays predictable. In the Approved example below, the badge switches to Approved and the note box still carries the approver's comment under Decision note. Two label details are handy to know when auditing: the note box switches its label to Reason whenever a record is cancelled or carries a cancel_reason value — which is also true when the automatic sweep expires a request because its linked task closed, storing \"Linked task closed\" as the reason. Pure TTL expirations carry the note \"Approval expired\". Missing optional fields simply do not render: a request with no project, task link or expiry shows only the metadata lines that apply, and a card without a note omits the note box entirely.",
        "image": "/guides/approvals-history-and-export/step-4.webp",
        "imageAlt": "Approved history record card with Approved badge, decision timestamp, actor and Decision note",
        "caption": "Approved records use the same card layout with an Approved badge and their recorded Decision note.",
        "callouts": [],
        "expectedResult": "You should recognize the shared card structure across Approved, Rejected, Expired and Cancelled items."
      },
      {
        "title": "Export the filtered results to CSV",
        "body": "Click Export CSV in the header to download a spreadsheet-ready file — the button is disabled when there are zero records in view. Export happens right in your browser from the records already loaded for your current outcome and project filters, so whatever combination of tabs and project dropdown you selected is exactly what lands in the file. The filename is approval-history-<outcome>-<date>.csv using today's UTC date (from an ISO timestamp), such as approval-history-rejected-2026-12-26.csv or approval-history-all-2026-12-26.csv. It writes 12 columns in a fixed order (full IDs and raw timestamps rather than the shortened labels on screen), quotes fields containing commas, quotes or line breaks safely, and prefixes cells whose first non-whitespace character is =, +, - or @ with an apostrophe so spreadsheet apps do not run text as formulas. A polite status announcement confirms how many records were exported.",
        "image": "/guides/approvals-history-and-export/step-5.webp",
        "imageAlt": "Terminal card documenting the CSV filename pattern, 12 column names and spreadsheet escaping rules",
        "caption": "The CSV export contains 12 fixed columns and mirrors the active outcome and project filters.",
        "callouts": [],
        "expectedResult": "You should see a downloaded approval-history CSV file matching your selected filters."
      },
      {
        "title": "Cross-check with the append-only Audit log",
        "body": "Decision history is a state view — one row per finished approval, showing where it ended up. For a complete event trail, open Audit log (/audit), which is append-only and records each thing that happened along the way, including approval.requested when the request was first created (a pending request never appears in Decision history, but its request event is already in the audit log). The capture here shows approval.rejected, approval.requested and approval.approved rows with their UTC timestamps, acting user ID, target approval ID and a summary naming the approval title. Type an action such as approval.expired or approval.cancelled into the Action field and click Apply to apply the filter, and use Actor to narrow to a specific user or system ID.",
        "image": "/guides/approvals-history-and-export/step-6.webp",
        "imageAlt": "Audit log rows showing approval.rejected, approval.requested and approval.approved with UTC times and actors",
        "caption": "The append-only Audit log adds request events and actor IDs alongside terminal decision outcomes.",
        "callouts": [],
        "expectedResult": "You should see matching approval.* events in the Audit log after clicking Apply."
      }
    ],
    "faq": [
      {
        "q": "Why is a pending request missing from Decision history?",
        "a": "Decision history only includes terminal outcomes — approved, rejected, expired and cancelled. Pending requests are still active and appear on the Approvals page under the Pending tab. Their creation is still visible on the Audit log as approval.requested."
      },
      {
        "q": "Does Export CSV export everything or only what is filtered on screen?",
        "a": "It exports the records matching your currently selected outcome tab and project dropdown — all loaded matching rows, not just the first handful visible on screen. Switch to All outcomes and All projects before exporting if you want a complete archive."
      },
      {
        "q": "Why do some notes start with an apostrophe in my spreadsheet?",
        "a": "The CSV exporter adds a leading single quote to any text cell whose first non-whitespace character is =, +, - or @. That protects people opening the CSV in spreadsheet software from formula injection and tells the app to treat the cell as plain text."
      },
      {
        "q": "Can I open Decision history with an agent API token via curl?",
        "a": "No. The /api/mc/approvals/history endpoint requires a human user session token (the same signed-in browser session the web page uses). Agent API tokens are not accepted there."
      }
    ],
    "relatedSlugs": [
      "approvals-human-in-the-loop",
      "audit-log-forensics",
      "reviews-completion-receipts",
      "refusals-why-agents-say-no"
    ]
  },
  {
    "slug": "reviews-completion-receipts",
    "category": "Approvals & governance",
    "title": "Use review gates and completion receipts",
    "audience": "beginner",
    "summary": "Turn on per-project require_review gates, review submitted agent work on /reviews with approve or reject decisions, and inspect immutable completion receipts.",
    "keywords": [
      "reviews",
      "review gate",
      "require_review",
      "completion receipts",
      "needs review",
      "approve task",
      "reject task feedback",
      "tokens in",
      "tokens out",
      "cost usd",
      "reviewer",
      "quality gate",
      "task result"
    ],
    "readingMinutes": 7,
    "prerequisites": [
      "You are signed in to Mission Control as an operator.",
      "A project exists with at least one worker agent able to run tasks."
    ],
    "routesCovered": [
      "/reviews",
      "/board",
      "/tasks/[id]"
    ],
    "steps": [
      {
        "title": "Open Reviews and filter the queue",
        "body": "Open Reviews in the left sidebar to visit /reviews. The header calls it a quality gate: approve or reject agent work awaiting review, and inspect immutable completion receipts. Two tabs switch between the two halves of the page — Needs review (selected by default) and Completion receipts. Above both views on the right are a search box and a project dropdown. Search filters the loaded list in your browser across titles, results, summaries or excerpts, feedback, reviewer IDs and item IDs; every space-separated word you type must match somewhere in the card, case does not matter, and matching is instant. The project dropdown (All projects by default) reloads both the review queue and the receipts list scoped to that project. Click Refresh to reload both lists together.",
        "image": "/guides/reviews-completion-receipts/step-1.webp",
        "imageAlt": "Reviews page header with Refresh, Needs review and Completion receipts tabs, search and project filter",
        "caption": "Reviews combines a Needs review queue and a Completion receipts archive under shared filters.",
        "callouts": [],
        "expectedResult": "You should see the Needs review and Completion receipts tabs and the search and project controls."
      },
      {
        "title": "Turn on require_review so worker completions pause for review",
        "body": "Review gating is controlled per project by a flag named require_review (it defaults to false). It is an API-managed project setting rather than a checkbox in the web project forms, so set it with a signed-in human session token by sending PATCH to /api/mc/projects/<PROJECT_ID> with {\"require_review\": true}, or include that field when creating a project. With the flag on, when a non-manager worker agent (any agent role other than coordinator or manager) tries to mark its task done through the API, Mission Control silently changes the saved status to review instead. Those tasks then appear on the Needs review tab — the queue endpoint lists only tasks in review, oldest-updated first — and on the Review column of the Task board. Humans and coordinator/manager roles are not redirected by this specific worker gate, and an operator can also move a task into review manually. The terminal example uses test-instance port 4210; a default local API listens on port 4100.",
        "image": "/guides/reviews-completion-receipts/step-2.webp",
        "imageAlt": "Terminal card showing PATCH request enabling require_review on a project with a session token",
        "caption": "The require_review project flag routes worker done updates into review instead of straight to done.",
        "callouts": [],
        "expectedResult": "You should see the project response return require_review set to true."
      },
      {
        "title": "Inspect a review card and its submitted result",
        "body": "On the Needs review tab, matching tasks render as cards in a two-column grid. Each card shows the task title, its project name (Project: Mobile App 2.0 here) and a status badge, followed by the SUBMITTED RESULT panel containing the task result text. Notice the card in this capture says \"No result text submitted.\" — that is the placeholder shown when the worker left result empty, and it is a useful signal to ask for a proper summary in your retry feedback. Below the result box you will find the Assignee agent ID and last-updated timestamp, plus an Open task link that takes you to the full task detail page (/tasks/[id]) to read run events and logs before deciding. Click anywhere else on a card to select it: the selected card gets a highlighted accent border, and the review editor below targets that task. The first card in the queue is selected automatically when results load.",
        "image": "/guides/reviews-completion-receipts/step-3.webp",
        "imageAlt": "Review task card for PR 48 auth middleware with Submitted result panel, assignee and Open task link",
        "caption": "Click a review card to select it, read SUBMITTED RESULT and use Open task for full run history.",
        "callouts": [],
        "expectedResult": "You should see a highlighted selected review card and its result text above the editor."
      },
      {
        "title": "Write Feedback and choose Approve or Reject",
        "body": "The editor card below the grid is titled Reviewing: followed by the selected task title. Type into the Feedback box (placeholder \"Add review notes or concrete retry instructions…\") and choose Approve or Reject. Approving completes the task (status becomes done) and immediately generates a completion receipt; any Feedback you wrote becomes the receipt summary. Rejecting sends the task back to queued so it can be worked again, and posts your feedback into the task's message thread as a system message. Feedback is required for rejection: the page shows \"Feedback is required to reject.\" whenever the box is blank, and the server also rejects empty-feedback rejections with a validation error. When it succeeds, a banner confirms what happened and both lists refresh. Via API, agent reviewers need tasks:write scope and a role containing reviewer, coordinator or manager (or manager privileges) and cannot review tasks assigned to themselves; decisions on tasks no longer in review fail with a conflict and reload the queue.",
        "image": "/guides/reviews-completion-receipts/step-4.webp",
        "imageAlt": "Review editor card with Feedback textarea, hint text and Approve and Reject buttons",
        "caption": "The Reviewing editor records Feedback, completes on Approve and requeues with feedback on Reject.",
        "callouts": [],
        "expectedResult": "You should see a confirmation banner and the task leave the Needs review queue."
      },
      {
        "title": "Inspect completion receipts and usage totals",
        "body": "Switch to the Completion receipts tab to browse approved work. Every approved review creates a permanent receipt that cannot be edited or deleted through the API. Each card shows the task title (or \"Completed task\"), creation date, an Approved badge, a project pill, and—when non-empty—a Note line with the summary and a box with up to 1,000 characters of the result excerpt. The three-column totals grid shows Tokens in, Tokens out and Cost — summed across all recorded run events for that task, with non-zero costs under one cent shown to up to four decimal places and other amounts to two. The footer names the Reviewer (\"Operator\" for a human, or \"Agent\" plus the first 8 characters of the agent ID) and links to View task. Summary comes from your approval feedback when non-empty, otherwise the first 200 characters of the result or the first 200 characters of the task title. With no receipts yet, the tab shows \"No completion receipts yet\". The terminal card shows the matching API fields (on test-instance port 4210 rather than default port 4100).",
        "image": "/guides/reviews-completion-receipts/step-5.webp",
        "imageAlt": "Terminal card showing the completion-receipts API response fields with usage totals and reviewer",
        "caption": "Completion receipts capture summary, result excerpt, token totals, cost and reviewer identity.",
        "callouts": [],
        "expectedResult": "You should see receipt cards (or the empty state) and usage totals under the Completion receipts tab."
      },
      {
        "title": "Follow outcomes back onto the Task board",
        "body": "After you decide on a review, the Task board (/board) reflects the new state immediately. Approved tasks leave Review and land in Done, with a separate completion receipt linked to the task (listed under Completion receipts and via its task receipts endpoint). Rejected tasks go back to the Queued column rather than Review — so if you want to rework the prompt or reassign the worker, open the task or check its message thread where the Review feedback message was posted. Tasks still awaiting a decision stay in the Review column, shown in the capture with their High priority badge, Needs review badge, Review link and Atlas Researcher assignee. Use the left or right chevron buttons beside the Move label on a card to shift it between adjacent columns manually, or click the task title to open its detail page and review the run event timeline. Filtering /reviews and /board by the same project is a quick weekly habit for spotting bottlenecks at the quality gate.",
        "image": "/guides/reviews-completion-receipts/step-6.webp",
        "imageAlt": "Task board Review column with a card in Review status, priority badge and assignee",
        "caption": "The Review column on the Task board shows work still gated until someone approves or requeues it.",
        "callouts": [],
        "expectedResult": "You should see approved tasks in Done, requeued tasks in Queued and undecided tasks in Review."
      }
    ],
    "faq": [
      {
        "q": "Why did my worker agent end up in review when it set status to done?",
        "a": "Its project has require_review set to true. When an agent without the coordinator or manager role updates a task to done through the API on a gated project, the server saves status review instead. To turn the gate off, PATCH the project with {\"require_review\": false} using a human session token."
      },
      {
        "q": "Where do Tokens in, Tokens out and Cost on a receipt come from?",
        "a": "When an approval is saved, Mission Control sums all TaskRunEvent usage records recorded for that task (tokens_in, tokens_out and cost_usd) into the receipt. A task with no run events logged will show zero usage."
      },
      {
        "q": "Why is the Reject button clickable when Feedback is empty?",
        "a": "The page shows the reminder \"Feedback is required to reject.\" next to the buttons, and the server enforces the rule too — a reject request with blank feedback returns a 422 validation error and the queue reloads. Always write concrete retry instructions before rejecting."
      },
      {
        "q": "Can a reviewer agent review work it wrote itself?",
        "a": "No. The review endpoint checks whether the reviewing agent is the task assignee and returns 403 Forbidden (\"Agents cannot review their own assigned tasks\") so agents never approve their own work."
      }
    ],
    "relatedSlugs": [
      "approvals-human-in-the-loop",
      "kanban-board-drag-and-statuses",
      "task-detail-page-and-comments",
      "configure-projects-and-repos",
      "approvals-history-and-export"
    ]
  },
  {
    "slug": "refusals-why-agents-say-no",
    "category": "Approvals & governance",
    "title": "Understand refusals and blocked actions",
    "audience": "beginner",
    "summary": "Learn why an agent action is refused, how to read and filter the Refusals log, and how to adjust token scopes, project access, and human approvals so safe work can proceed.",
    "keywords": [
      "refusals",
      "blocked actions",
      "why agent said no",
      "scope_denied",
      "permission_denied",
      "agent scopes",
      "token scopes",
      "permissions",
      "workspace policy",
      "governance",
      "agent tokens",
      "project access",
      "human approval",
      "audit log",
      "policy.refusal",
      "auto refresh"
    ],
    "readingMinutes": 7,
    "prerequisites": [
      "An operator login to your self-hosted Mission Control panel (by default http://localhost:3100 when using make dev or Docker Compose).",
      "At least one registered agent if you want to follow the permission-fix steps."
    ],
    "routesCovered": [
      "/refusals",
      "/security",
      "/agents/[id]",
      "/approvals",
      "/audit"
    ],
    "steps": [
      {
        "title": "Open Refusals and check the refresh controls",
        "body": "Open Refusals in the left sidebar under Insights, or visit /refusals directly on your local panel (for example http://localhost:3100/refusals on a default self-hosted setup; the screenshots were captured on a test instance on port 4210, which you can see in the top bar). The subtitle explains the idea in one line: this is a list of attempts agents made that the workspace refused, newest first. By default Auto-refresh off is active, which keeps the list steady while you read. Click it to switch to auto-refresh on (10s) when you are actively testing an agent and want new refusals to appear without clicking anything. Use the Refresh button beside it whenever you want to reload the current view once. Pages show up to 50 refusals at a time.",
        "image": "/guides/refusals-why-agents-say-no/step-1.webp",
        "imageAlt": "Refusals page on /refusals showing header refresh buttons, filters, and empty state",
        "caption": "Refusals lives under Insights in the sidebar and starts with auto-refresh turned off.",
        "callouts": [
          "1: Toggle auto-refresh to poll for new refusal entries every 10 seconds.",
          "2: Click Refresh to reload the current refusal view immediately."
        ],
        "expectedResult": "You should see the Governance / Refusals heading, refresh controls on the top right, and the filter card below."
      },
      {
        "title": "Filter by agent and an exact reason name",
        "body": "The filter bar narrows refusals in two ways. Pick a name in the Agent dropdown (such as a specific researcher or builder agent) and it applies straight away, resetting you to the first page. Type into Reason (exact match) and then click Apply filters (or press Enter in the form) to run that filter. Exact match means spelling matters: typing scope_denied matches the reason scope_denied, while typing just scope matches nothing. The placeholder scope_denied or permission_denied shows the shape of typical reason names. Combine both fields to isolate one agent's permission errors, and click Clear (which appears once a filter is set or typed) to reset everything back to All agents.",
        "image": "/guides/refusals-why-agents-say-no/step-2.webp",
        "imageAlt": "Close crop of the Refusals filter bar with Agent dropdown and Reason exact match field",
        "caption": "Agent selection applies immediately; the Reason box applies when you submit with Apply filters.",
        "callouts": [
          "1: Choose one agent from the Agent dropdown to apply that filter immediately.",
          "2: Enter the exact reason string here, then click Apply filters to the right."
        ],
        "expectedResult": "You should see either a filtered refusal list or an empty state explaining that no refused attempts match the current exact-match filters."
      },
      {
        "title": "Read the columns, reason colors, and empty state",
        "body": "When refusals exist, each row shows six columns: Time (relative time with exact date and time on hover), Agent (the agent name, or an Operator label if a person triggered the refusal), Action in monospace, Reason as a colored badge, Target, and Detail. Reason badges use amber for scope_denied and rose for other reasons. Target combines the target type and a shortened ID like type/shortid, and Detail shows redacted context about what was attempted rather than raw secrets. The screenshot here shows No refusals recorded on an unfiltered workspace, which is good news: nothing has been blocked yet. Remember that an agent refusing in its own chat text is not the same thing as a recorded workspace refusal; entries land here when a refusal is recorded against this workspace.",
        "image": "/guides/refusals-why-agents-say-no/step-3.webp",
        "imageAlt": "Empty state card reading No refusals recorded with explanation of blocked policy attempts",
        "caption": "No refusals recorded means this workspace currently has no matching blocked attempts.",
        "callouts": [],
        "expectedResult": "You should see either the dashed No refusals recorded card (or filter-empty message) or rows with Time, Agent, Action, Reason, Target, and Detail columns."
      },
      {
        "title": "Decode the reason and the missing scope",
        "body": "Start with the Reason badge and the Detail text together. When a refusal comes from scope checks, the reason is typically scope_denied and the underlying API response explains which permission was missing, for example detail: \"Missing required scope: tasks:write\". Mission Control enforces token scopes for agent principals on scoped endpoints, so the scopes attached to the bearer token the agent is using decide what API calls it can make. The six built-in token scopes are listed in the card. Keep in mind that a refusal can also come from policy hooks, budget guards, or project access rules rather than a missing token scope; always read Detail and the Action name before changing anything, because granting broad permissions for a policy problem hides the real rule you actually wanted.",
        "image": "/guides/refusals-why-agents-say-no/step-4.webp",
        "imageAlt": "Dark reference card listing refusal badge colors, a 403 missing scope example, and token scopes",
        "caption": "Pair the exact reason string with the 403 detail message to find which permission blocked the call.",
        "callouts": [],
        "expectedResult": "You should see the specific reason string and detail message that tell you whether a token scope, project membership, or policy rule caused the block."
      },
      {
        "title": "Fix scopes and project access on the agent",
        "body": "Open the affected agent's detail page (/agents/[id]) to check its configuration. Click Edit to open the Edit agent dialog: there you can adjust Scopes (comma-separated, or left blank to inherit the token scopes you issue later) and tick the Projects checkboxes so the agent can see and work in the right project. For bearer-token API calls, the token's own scope list is what the API checks: scroll to the Agent tokens card, click Create token, tick the needed scopes under Scopes (all six are preselected by default, so untick anything you do not want), and click Create token. Copy the secret right away because it is only shown once, then update the agent runtime's token setting with the new value. If API calls still return forbidden with an agent-disabled message, check that the agent itself is not disabled.",
        "image": "/guides/refusals-why-agents-say-no/step-5.webp",
        "imageAlt": "Agent detail page crop with Edit button, Profile and binding card showing Scopes and Projects",
        "caption": "Use Edit for profile scopes and project membership, and Create token to mint a token with the right scopes.",
        "callouts": [
          "1: Click Edit to update the agent profile's Scopes and assigned Projects.",
          "2: Profile Scopes can inherit from tokens, while bearer-token checks use the token's own scopes."
        ],
        "expectedResult": "You should see the updated Scopes and Projects values on the agent page, and a newly issued token carrying the required scope checkboxes."
      },
      {
        "title": "Use human approvals when policy requires review",
        "body": "Not every refusal should be fixed by giving an agent more standing permission. When an action is sensitive by design, such as rotating keys or deploying to a live environment, the safer path is a human decision. Open Approvals (/approvals) and click Request approval to file a request on the agent's behalf, or ask the agent to use its approvals:request capability if it has that scope. Approvers can review Pending requests and choose Approve, Reject, or Cancel, or click Expiry to set a time limit (in minutes) after which the request automatically expires. Outcome tabs let you browse Pending, Approved, Rejected, Expired, Cancelled, and All requests. Every decision is recorded in the audit log, and Decision history lets you revisit past outcomes with notes. Once an approval is granted, have the agent retry the gated action within whatever limits the approval grants rather than leaving the permission wide open forever.",
        "image": "/guides/refusals-why-agents-say-no/step-6.webp",
        "imageAlt": "Approvals page crop showing Request approval button, status tabs, and a pending approval card",
        "caption": "Approvals gives sensitive work a human decision path instead of permanently widening agent scopes.",
        "callouts": [],
        "expectedResult": "You should see the Request approval button and status tabs, and a newly created request under the Pending tab after you submit one."
      },
      {
        "title": "Track the 24-hour count and cross-check Audit log",
        "body": "Two places help you confirm whether a fix worked. On Security (/security), the Fleet security posture row (visible to admin users) shows Refusals (24h) for the last day with a sub-line showing the all-time total policy refusals. Watch both numbers while your agent retries its work: a flat 24-hour counter and new successful tasks mean the block is resolved. You can also cross-check in Audit log (/audit), because recording a refusal also writes an audit event with action policy.refusal, summary like Refusal recorded (reason), and metadata holding refusal_action and reason. In Audit log, type policy.refusal into Action and click Apply to pull those events up alongside approval and task events. Note that on /refusals the list endpoint is an operator view, while agents report or write refusal records through the API.",
        "image": "/guides/refusals-why-agents-say-no/step-7.webp",
        "imageAlt": "Fleet security posture row showing Refusals (24h), Pending approvals, MCP tools, and Provider profiles cards",
        "caption": "Security posture summarizes recent refusals, and Audit log stores matching policy.refusal events.",
        "callouts": [
          "1: Refusals (24h) counts recent refusals, with the all-time policy refusal total underneath."
        ],
        "expectedResult": "You should see the Refusals (24h) metric on Security and matching policy.refusal entries when filtering Action in the Audit log."
      }
    ],
    "faq": [
      {
        "q": "Why does /refusals say No refusals recorded even though an agent told me it could not do something?",
        "a": "The page lists recorded refusal events stored by the workspace, not an agent's own natural-language apology in chat. A model may decline an unsafe instruction on its own without calling a blocked API endpoint. Entries appear on /refusals when a blocked attempt is recorded through the refusals API or workspace policy tooling, with its action, reason, and redacted detail."
      },
      {
        "q": "I typed part of a reason like scope and got zero rows. Why?",
        "a": "Reason (exact match) compares the whole reason string, not a substring. Use the full exact reason name, such as scope_denied, and click Apply filters. You can click Clear to remove both agent and reason filters and confirm rows come back."
      },
      {
        "q": "I added scopes in Edit agent, but the agent still gets blocked. What else should I check?",
        "a": "Check the scopes on the bearer token itself: agent API calls authenticate with an Agent token, and scope checks compare required scopes against that token's scope list. Issue a fresh token via Create token on the agent page with the needed scope ticked, copy it at the one-time reveal, and configure the agent runtime with it. Also verify the project is ticked under Projects and the agent is not disabled."
      },
      {
        "q": "Should I just grant every scope to stop refusals?",
        "a": "Usually no. Grant only the specific scope named by the 403 detail, such as tasks:write, and keep approvals:request or human approvals in place for sensitive operations. Narrow scopes and approval gates protect the workspace while still letting routine tasks proceed."
      }
    ],
    "relatedSlugs": [
      "audit-log-forensics",
      "approvals-human-in-the-loop",
      "agent-detail-and-token-safety",
      "governance-rules-and-policies"
    ]
  },
  {
    "slug": "audit-log-forensics",
    "category": "Approvals & governance",
    "title": "Search the Audit log to see who did what",
    "audience": "beginner",
    "summary": "Learn how to filter Mission Control's append-only Audit log by exact action and actor ID, match events to timestamps and targets, expand metadata, and troubleshoot unexpected changes.",
    "keywords": [
      "audit log",
      "audit trail",
      "who did what",
      "action filter",
      "actor id",
      "accountability",
      "metadata json",
      "policy.refusal",
      "approval history",
      "decision history",
      "task.created",
      "task.updated",
      "export csv",
      "forensics",
      "troubleshoot changes",
      "pagination",
      "per page",
      "append-only"
    ],
    "readingMinutes": 6,
    "prerequisites": [
      "A signed-in operator account on your local Mission Control panel (by default http://localhost:3100 when using make dev or Docker Compose).",
      "Optional: the full user or agent UUID if you already know whose activity you want to inspect."
    ],
    "routesCovered": [
      "/audit",
      "/approvals/history",
      "/approvals"
    ],
    "steps": [
      {
        "title": "Open the Audit log and understand append-only history",
        "body": "Open Audit log from the Insights section of the left sidebar, or go straight to /audit (for example http://localhost:3100/audit on a default setup; the screenshots were captured on a test instance on port 4210, which appears in the top bar). The page eyebrow reads Accountability, and the subtitle shows how many events are on this instance — 47 events recorded on this instance in the screenshot — followed by the important promise: Audit entries are append-only. That means the panel records activity as new entries rather than editing or deleting old ones, so you have a trustworthy trail when something changes unexpectedly. Events are listed newest first. Click Refresh at the top right to pull the latest events for the page and filters you are already viewing. Audit log is not live-streamed continuously, so click Refresh if you are watching for a specific action to happen.",
        "image": "/guides/audit-log-forensics/step-1.webp",
        "imageAlt": "Full Audit log page showing sidebar, Refresh button, filter bar, and event table with 47 events",
        "caption": "Audit log is an append-only record of actions across tasks, approvals, tokens, and projects.",
        "callouts": [
          "1: Click Refresh to load the latest events for the current page and filters."
        ],
        "expectedResult": "You should see the Audit log heading, an event count in the subtitle, and the filter card above the event table."
      },
      {
        "title": "Filter by exact Action and remember to click Apply",
        "body": "Typing into the filter boxes does not change the table by itself. The screenshot catches this exact moment: the Action box contains task.created, yet the table still shows approval.rejected and approval.requested rows and the counter still says Showing 1–25 of 47. To run the search, click the cyan Apply button (or press Enter inside the form). Once applied, Action matches exact dotted event names such as task.created, task.updated, approval.approved, approval.rejected, policy.refusal, schedule.fired, schedule.run_now, or pipeline_run.paused — partial prefixes do not match. Applied filters appear as Active filters badges under the form, the subtitle switches to saying how many events match the current filters, and the page counter resets to page 1. Use Clear to wipe both draft and applied filters.",
        "image": "/guides/audit-log-forensics/step-2.webp",
        "imageAlt": "Close crop of Audit log filter bar showing task.created typed in Action and Apply button above unfiltered results",
        "caption": "Draft filter text is not applied until you click Apply; the Showing counter tells you what is live.",
        "callouts": [
          "1: Enter an exact dotted action name in the Action field, such as task.created.",
          "2: Click Apply to submit both filters and jump back to page 1."
        ],
        "expectedResult": "You should see Active filters badges and a matching-events count in the subtitle after clicking Apply, or an empty state with a Clear filters button if nothing matches."
      },
      {
        "title": "Match each row by Time, Actor, Target, and Summary",
        "body": "The table columns work together like a timeline. TIME shows a friendly relative time such as 17s ago with the exact UTC timestamp (2026-12-26 07:44:09 UTC) right underneath. ACTION is the machine event name in cyan monospace. ACTOR shows the actor kind — for example user, agent, or system — with its UUID below; when an automated schedule fires a task, you may see system with actor ID scheduler instead of a person. TARGET shows what was changed, such as approval or task, plus its UUID, or a dash when there is no single target. SUMMARY puts it into plain words, like Approval 'Install third-party skills bundle' rejected. In the screenshot you can literally pair a request and a decision: the top two rows share the same target ID and actor, one row earlier for approval.requested and 17s ago for approval.rejected. Hover over any truncated ID in Actor or Target to see its full value in a tooltip, and copy that full ID into the Actor filter when you want everything one specific user or agent did. Actor filtering is also exact-match on the full ID, not a prefix.",
        "image": "/guides/audit-log-forensics/step-3.webp",
        "imageAlt": "Audit table crop showing Time, Action, Actor, Target, and Summary columns with approval event rows",
        "caption": "Match target IDs and actor IDs across rows to reconstruct a request-then-decision sequence.",
        "callouts": [],
        "expectedResult": "You should see rows sorted newest first with both relative and UTC times, and you can hover a truncated ID to read the full identifier."
      },
      {
        "title": "Expand a row to inspect its JSON Metadata",
        "body": "When an event carries extra context, a downward chevron button appears at the far right of its row. Click it to open an expanded Metadata row underneath; click again to collapse it. Inside, Mission Control pretty-prints the event's metadata object as two-space-indented JSON in a scrollable monospace block, so even long payloads are readable without leaving the page. Rows that have no extra metadata do not render a chevron at all. On narrow mobile layouts, the equivalent control is a text button labeled Show metadata (which changes to Hide metadata). Applying new filters collapses open rows so stale detail panes do not linger. The reference card below shows two realistic metadata shapes you will run into: a refusal entry carrying the refused reason, and a task creation event linking back to the pipeline run and step that spawned it.",
        "image": "/guides/audit-log-forensics/step-4.webp",
        "imageAlt": "Reference card showing two example pretty-printed JSON audit metadata payloads",
        "caption": "Expanded metadata renders as scrollable JSON containing fields specific to each action type.",
        "callouts": [],
        "expectedResult": "You should see an extra row labeled Metadata open beneath any event that has a chevron, displaying formatted JSON you can scroll horizontally and vertically."
      },
      {
        "title": "Adjust Per page, page through history, or query the API",
        "body": "In the filter bar, the Per page dropdown offers 25, 50, or 100 rows and immediately returns you to page 1 when changed. At the bottom of the table, Previous and Next move by one page (they disable automatically at the first and last page), next to a counter like page 1 / 2 and the range text Showing 1–25 of 47. For bigger forensic pulls, the JSON API behind the page is GET /api/mc/audit on your API base URL (by default http://127.0.0.1:4100 with make dev; the terminal card shows the capture test instance on port 4210 — substitute your own API base URL) and accepts limit (1 to 200), offset, action, and actor as query parameters. Using curl -sG with --data-urlencode, as shown in the terminal card, safely encodes exact action strings and full UUIDs for you. The response contains an items list and a total count, which is handy for scripting checks such as confirming zero policy.refusal events since a permission fix. API calls need a logged-in operator bearer token; keep it in an environment variable like $FMC_TOKEN rather than pasting secrets into scripts.",
        "image": "/guides/audit-log-forensics/step-5.webp",
        "imageAlt": "Terminal card with curl examples for filtering and paginating the audit API",
        "caption": "The API accepts limit up to 200 per request and the same exact-match action and actor filters.",
        "callouts": [],
        "expectedResult": "You should see page counts update with Next and Previous in the UI, and JSON with items and total when calling the API endpoint with a valid token."
      },
      {
        "title": "Investigate an unexpected change with Decision history",
        "body": "Here is a practical sequence when a task or approval changed and you do not know why. First, go to /audit and filter Action to the kind of change you suspect — for example approval.rejected or task.updated — and click Apply. Use the exact UTC timestamps to find events from the incident window, hover the Actor ID to copy the full ID, and put it in Actor so you see everything else that same user or agent did right before and after. Cross-check the Target UUID against the record ID on the task or approval page. For approvals, open Decision history (from the Decision history link on Approvals or at /approvals/history), pictured above: it lists Approved, Rejected, Expired, and Cancelled decisions with decision notes, expiry metadata, actors, and project filters. Use the outcome tabs or project selector to narrow down, and click Export CSV to save a spreadsheet-friendly report for an incident handoff. Because entries are append-only, the original record stays available even after later fixes.",
        "image": "/guides/audit-log-forensics/step-6.webp",
        "imageAlt": "Decision history page showing outcome filters, Export CSV button, and a rejected approval record with note",
        "caption": "Pair Audit log action and actor filters with Decision history notes and CSV exports.",
        "callouts": [],
        "expectedResult": "You should see Decision history filtered by outcome or project, with decision notes and an Export CSV download you can save locally."
      }
    ],
    "faq": [
      {
        "q": "Why does the table not change when I type into Action or Actor?",
        "a": "Both boxes hold draft text until you submit the filter form. Click the Apply button or press Enter while focused in a filter field. Once applied, badges under the form show your Active filters and the subtitle reports how many events match."
      },
      {
        "q": "Can I filter by a short ID prefix like 88df0b9d?",
        "a": "No. Both the UI and the API compare Actor against the exact actor_id value, so a prefix will return No events match these filters. Hover over the truncated ID in the Actor column to reveal the full UUID, copy it, and paste the complete string into the Actor field."
      },
      {
        "q": "What are common action names worth trying first?",
        "a": "Start with task.created and task.updated for board changes, approval.requested, approval.approved, and approval.rejected for human decisions, policy.refusal for recorded refusals, schedule.fired and schedule.run_now for scheduled jobs, and pipeline_run.paused or pipeline_run.cancelled for run controls."
      },
      {
        "q": "Why do some rows have no expand chevron?",
        "a": "The chevron only renders when an event has a non-empty metadata object. Even without metadata, you still get the exact timestamp, actor type and ID, target type and ID, and human-readable summary on the row itself."
      }
    ],
    "relatedSlugs": [
      "refusals-why-agents-say-no",
      "approvals-history-and-export",
      "approvals-human-in-the-loop",
      "governance-rules-and-policies"
    ]
  },
  {
    "slug": "schedules-cron-and-intervals",
    "category": "Automation & pipelines",
    "title": "Schedule recurring agent jobs with cron or intervals",
    "audience": "beginner",
    "summary": "Create recurring Mission Control jobs on cron expressions or minute intervals, set an IANA timezone, preview the next five runs before saving, and use Run now safely.",
    "keywords": [
      "schedules",
      "cron",
      "cron expression",
      "interval minutes",
      "timezone",
      "IANA timezone",
      "live preview",
      "next runs",
      "run now",
      "recurring tasks",
      "scheduled jobs",
      "automation",
      "daily digest",
      "weekdays schedule",
      "enable disable schedule",
      "materialize tasks",
      "task prompt"
    ],
    "readingMinutes": 7,
    "prerequisites": [
      "An operator login to your local Mission Control workspace (by default http://localhost:3100 when using make dev or Docker Compose).",
      "At least one project created, because every schedule belongs to a project."
    ],
    "routesCovered": [
      "/schedules",
      "/board",
      "/queue",
      "/tasks/[id]"
    ],
    "steps": [
      {
        "title": "Open Schedules and click New schedule",
        "body": "Open Schedules in the left sidebar or visit /schedules directly, such as http://localhost:3100/schedules on a default setup (screenshots were captured on a test instance on port 4210). The subtitle sums up what it does: run recurring agent tasks on cron expressions or minute intervals, with timezone-aware previews. On a fresh workspace you will see No schedules yet and a note that schedules materialize recurring tasks automatically or trigger them on demand. Both the cyan New schedule button in the page header and the one inside the empty card open the same creation dialog. Refresh reloads your schedules, projects, and agents. Once you save at least one enabled schedule, the background scheduler checks about every 15 seconds for due enabled schedules and creates a queued task for each one that is due.",
        "image": "/guides/schedules-cron-and-intervals/step-1.webp",
        "imageAlt": "Schedules page showing No schedules yet empty state and New schedule buttons",
        "caption": "Schedules can create tasks automatically on a timer or on demand from a saved card.",
        "callouts": [
          "1: Click New schedule in the header (or in the empty card) to open the form."
        ],
        "expectedResult": "You should see the New schedule modal over the dimmed Schedules page after clicking either button."
      },
      {
        "title": "Fill in Name, Project, and Task prompt",
        "body": "The top of the form has three basics. Name is required (up to 200 characters); the placeholder suggests Daily engineering digest. Pick a project in the required Project dropdown — it starts with your first project preselected, and changing it later resets the Assignee agent field because assignees must belong to that project. Project is locked after creation, so choose carefully now. Task prompt is the multiline instruction placed on every materialized task (as the helper text states). Leave it blank and the schedule name becomes the task description. Every created task gets a title of [Scheduled] plus your schedule name — for example [Scheduled] Daily engineering digest, trimmed to 300 characters max — and starts in queued status.",
        "image": "/guides/schedules-cron-and-intervals/step-2.webp",
        "imageAlt": "New schedule modal top showing Name, Project, and Task prompt fields with helper text",
        "caption": "Every generated task uses your schedule Name in its title and Task prompt as its instructions.",
        "callouts": [
          "1: Name is required and appears in each task title as [Scheduled] <name>."
        ],
        "expectedResult": "You should see your chosen name, project, and prompt filled into the top fields of the dialog with no red error banner."
      },
      {
        "title": "Pick Cron or Interval timing, presets, and Timezone",
        "body": "In Schedule timing, pick a timing radio. Cron expression (default) uses five cron fields in the order minute hour day month weekday: 0 9 * * * means 09:00 daily. The four preset buttons fill the cron box for you: Every hour (0 * * * *), Daily 09:00 (0 9 * * *), Weekdays 09:00 (0 9 * * 1-5), and Weekly Monday (0 9 * * 1). You can also type wildcards (*), steps (*/15), ranges (1-5), and comma lists (9,17); weekdays run 0–7 where 0 and 7 are Sunday. Timezone takes an IANA name like UTC or America/New_York — cron times follow wall-clock time in that zone (nonexistent spring-forward DST times are skipped). Choosing Interval (minutes) swaps cron fields for a number box from 1 to 10080 minutes (60 hourly, 1440 daily) plus Timezone; intervals add fixed minutes to the calculation time instead of matching clock hours. The Live preview button sits at the bottom of this panel.",
        "image": "/guides/schedules-cron-and-intervals/step-3.webp",
        "imageAlt": "Complete Schedule timing panel with Cron radio, presets, cron and timezone fields, and Live preview button",
        "caption": "Cron follows wall-clock times in your Timezone; intervals repeat every fixed number of minutes.",
        "callouts": [],
        "expectedResult": "You should see your chosen timing radio and fields, and for cron the selected preset highlighted next to your cron string."
      },
      {
        "title": "Run Live preview and save with the right defaults",
        "body": "This view shows the complete New schedule dialog. Click Live preview at the bottom of the Schedule timing box to send your timing and Timezone to the server without saving. The screenshot was taken before clicking it, so no results box is rendered yet; after a valid preview, a Next 5 runs (UTC ISO) box appears below the button showing UTC timestamps on the left and your local formatted times on the right. An invalid cron or timezone shows an inline error beside the button. Below timing, set Priority (Low, Normal by default, High, or Urgent) and optionally choose an Assignee agent — the dropdown lists only agents assigned to your chosen project, or Unassigned. Just above the sticky footer sits the Enabled checkbox (checked by default, partly tucked under the footer until you scroll the dialog body slightly); leave it checked for automatic runs or uncheck to save paused. Click Cancel to discard or Create schedule to save.",
        "image": "/guides/schedules-cron-and-intervals/step-4.webp",
        "imageAlt": "Full New schedule modal showing all fields, Live preview button, Enabled checkbox, and Cancel and Create schedule footer",
        "caption": "Preview computes five upcoming runs on the server before you commit with Create schedule.",
        "callouts": [],
        "expectedResult": "You should see the five preview rows under Live preview after clicking it, and a Created schedule notice plus a new card after clicking Create schedule."
      },
      {
        "title": "Find the tasks your schedule creates on the Task board",
        "body": "Every run creates an ordinary task on the Task board (/board) and in the Queue (/queue), not a hidden background job. Open the Task board and choose the schedule's project in the All projects dropdown. Typing Scheduled into the Search tasks box (which searches title or description) filters for [Scheduled] task titles. The screenshot here shows the workspace's existing demo tasks rather than a run from our example schedule yet — once your schedule fires or you click Run now, its [Scheduled] tasks appear in the Queued column alongside them. Leave Assignee agent as Unassigned and the task enters the shared queue for an agent or operator to claim; set an assignee and it goes straight to that agent as long as they belong to the project. Click a task to read the prompt in its description and follow its status and result.",
        "image": "/guides/schedules-cron-and-intervals/step-5.webp",
        "imageAlt": "Task board page with project, assignee, and priority filters, search box, and Kanban task columns",
        "caption": "Each run materializes a normal [Scheduled] task you can filter and track on the board.",
        "callouts": [],
        "expectedResult": "You should see [Scheduled] tasks for your schedule's project when filtering the board by project or searching for Scheduled."
      },
      {
        "title": "Use Run now safely and manage cards with Edit, Disable, or Delete",
        "body": "Saved schedules appear as cards with an Enabled or Disabled badge, priority badge, project and timezone sub-line, Frequency (friendly label plus raw cron text for cron schedules), and Next run (or Paused when disabled). Last run appears once run, along with a prompt preview. Action buttons sit in the header (Edit, Delete) and bottom bar (Run now and Disable or Enable), as summarized in the reference card. Run now calls POST /api/mc/schedules/{id}/run-now and has three safety rules to remember: it works even while Disabled, it updates Last run without changing the scheduled Next run time, and every click creates a fresh task with no duplicate check — so click once. After a manual run in your session, a Task created alert with an Open created task link appears on the card. Disable pauses automatic firing without touching existing tasks. Edit opens Edit schedule with Save changes (Project stays locked). Delete confirms and keeps all already-created tasks.",
        "image": "/guides/schedules-cron-and-intervals/step-6.webp",
        "imageAlt": "Dark reference card summarizing schedule card layout and Run now, Disable, Edit, and Delete effects",
        "caption": "Run now adds one extra queued task immediately and never shifts the regular Next run schedule.",
        "callouts": [],
        "expectedResult": "You should see a Task created confirmation on the schedule card with an Open created task link, while Next run stays on its normal schedule."
      }
    ],
    "faq": [
      {
        "q": "Why do my Live preview times not look like 9 AM?",
        "a": "Live preview shows two columns: the UTC ISO timestamp on the left and your browser's local formatted time on the right. Check that the Timezone field is a valid IANA zone like America/New_York rather than a fixed offset or abbreviation, and remember your browser's local clock may itself be in a different timezone from the schedule."
      },
      {
        "q": "What is the difference between disabling a schedule and clicking Cancel?",
        "a": "Cancel closes the dialog without saving changes. Disable is on the saved schedule card: it stops automatic background firing and changes the card's badge to Disabled and Next run display to Paused, but you can still fire a task manually with Run now."
      },
      {
        "q": "Can I move an existing schedule to a different project?",
        "a": "Not through the Edit form — the Project dropdown is disabled when editing an existing schedule. Delete the schedule (which keeps all tasks it already created) and create a fresh schedule in the project you want."
      },
      {
        "q": "What happens if the server is down when a job was due?",
        "a": "On each tick the scheduler advances Next run to a future occurrence after the current time before materializing one task for the due schedule, so it does not replay every missed tick as a huge backlog. Background scheduling runs only while enabled on the server (controlled by FMC_SCHEDULER_ENABLED)."
      }
    ],
    "relatedSlugs": [
      "pipelines-sequential-workflows",
      "blueprints-ready-made-setups",
      "kanban-board-drag-and-statuses",
      "approvals-human-in-the-loop"
    ]
  },
  {
    "slug": "pipelines-sequential-workflows",
    "category": "Automation & pipelines",
    "title": "Build reusable workflows with Pipelines",
    "audience": "beginner",
    "summary": "Learn how pipeline templates turn repeatable multi-step workflows into ordinary tasks: build sequential chains or dependency graphs, freeze snapshots on launch, and track runs.",
    "keywords": [
      "pipelines",
      "pipeline templates",
      "workflows",
      "sequential workflow",
      "dag",
      "depends on",
      "parallel steps",
      "fan-out fan-in",
      "pipeline run",
      "launch run",
      "task materialization",
      "reusable workflows",
      "role hint",
      "archive template",
      "workflow builder",
      "step chain"
    ],
    "readingMinutes": 7,
    "prerequisites": [
      "A signed-in Mission Control account on your local panel (by default http://localhost:3100 when using make dev or Docker Compose).",
      "An admin account if you want to create or edit pipeline templates; any operator can launch runs from existing active templates."
    ],
    "routesCovered": [
      "/pipelines",
      "/pipelines/runs/[id]",
      "/workflow-dag",
      "/tasks/[id]"
    ],
    "steps": [
      {
        "title": "Tour the Pipelines page and template library",
        "body": "Open Pipelines in the left sidebar under Workspace, or go to /pipelines. The page tagline is the whole idea in one sentence: Reusable workflows become ordinary tasks, one ready step at a time. A pipeline template is a saved blueprint of ordered steps — titles, task instructions, optional role hints, and dependency links — not work that is currently running. The library has two view tabs: Templates (the reusable blueprints, pictured) and Recent runs (launches; clicking one opens its run detail page). Inside Templates, the Active and Archived toggle buttons with counts show live templates versus archived ones. The screenshot shows Active (0) with No active pipeline templates. Only admin users see the New pipeline creation button; non-admins see an empty-state note that an admin can create a template for their team. Both admin and non-admin operators can use New run to launch from any existing active template.",
        "image": "/guides/pipelines-sequential-workflows/step-1.webp",
        "imageAlt": "Pipelines page showing Templates and Recent runs tabs, Active filter, and empty template library",
        "caption": "Templates are reusable blueprints; runs are the actual task-producing instances.",
        "callouts": [
          "1: Admins use New pipeline in the header to build a template.",
          "2: New run opens the launch dialog to start work from an active template."
        ],
        "expectedResult": "You should see the Templates tab selected with the Active and Archived counts, or the New pipeline template modal after clicking New pipeline."
      },
      {
        "title": "Name the template and lay out its step rows",
        "body": "Click New pipeline to open the New pipeline template dialog (admin only). Its subtitle explains an important guarantee: Define reusable steps. Runs freeze an immutable snapshot of these steps when started. Fill in Template name (required, up to 200 characters — the placeholder suggests Release checklist) and an optional Description explaining what the workflow accomplishes. The form opens with two blank step rows and a Steps count heading. Use Add step on the right to add more rows, up to a maximum of 50 steps per template. Inside each row, small arrow buttons move the step up or down in position, and the trash icon removes a step (disabled when only one row remains). Keep step instructions concrete because each row's description later becomes part of a real task's brief.",
        "image": "/guides/pipelines-sequential-workflows/step-2.webp",
        "imageAlt": "Top of New pipeline template dialog with Template name, Description, Steps count, and Add step button",
        "caption": "Give the template a clear name and description, then build out its ordered step list.",
        "callouts": [
          "1: Template name is required; Description is an optional summary of the workflow.",
          "2: Add step appends another step row to the template definition."
        ],
        "expectedResult": "You should see your template name and description entered and at least one step row ready to edit below."
      },
      {
        "title": "Configure step fields and Depends on ordering",
        "body": "Each step card has five input fields arranged in two rows (three on top, two below on wide screens). Step title (required, up to 300 characters) is the human name of the work, like Draft release notes. Step key (optional) defaults to step-1, step-2, and so on, and lets other steps refer to it in dependencies — allowed characters are letters, digits, hyphens, and underscores, starting with a letter or digit (max 80 characters). Role hint (optional, max 80 characters, placeholder reviewer) is a label shown on template and run cards to suggest the kind of worker; by itself it does not pick a specific agent. Depends on controls execution order: leave it blank on a later step and it runs after the previous step (sequential default); enter [] for a parallel root; or type specific step keys. The step Description field is the instruction text placed into the generated task. Chain preview appears at the bottom of the dialog once step titles validate.",
        "image": "/guides/pipelines-sequential-workflows/step-3.webp",
        "imageAlt": "Complete Step 1 card showing Step title, Step key, Role hint, Depends on, and Description inputs",
        "caption": "A step card's Depends on value decides whether work chains sequentially or branches in parallel.",
        "callouts": [
          "1: Depends on controls which earlier steps must finish before this one starts.",
          "2: Role hint labels the intended role on cards but does not auto-assign an agent."
        ],
        "expectedResult": "You should see your custom step title, key, and dependencies reflected in the step card header line (STEP N plus its key) and Chain preview."
      },
      {
        "title": "Understand sequential chains versus parallel DAG dependencies",
        "body": "There is no sequential-versus-DAG mode switch inside the template modal; ordering comes from Depends on (templates also store a mode field defaulting to sequential via the API). The reference card shows exact Depends on inputs. Blank on a later step means depend on the previous step, forming a sequential chain. Typing [] (or none) sets an explicit empty list, making that step a parallel root that can start alongside other roots. A comma-separated list like test-a, test-b waits until all named steps are done — a fan-in join, while multiple steps depending on one key give fan-out (a DAG). Clicking Create template (or Save template when editing) validates 1–50 steps, non-empty titles, unique valid keys, no self-dependency, no unknown keys, and no cycles. Errors list in a red box at the top until fixed.",
        "image": "/guides/pipelines-sequential-workflows/step-4.webp",
        "imageAlt": "Dark reference card showing Depends on input syntax for sequential, parallel root, and fan-in patterns plus validation rules",
        "caption": "Blank chains after the previous step; [] creates parallel roots; key lists create fan-in joins.",
        "callouts": [],
        "expectedResult": "You should see a clean Chain preview bar at the bottom of the dialog when your dependency graph is valid, and a red error list if any rule is violated."
      },
      {
        "title": "Launch a run and watch steps become normal tasks",
        "body": "Click New run on /pipelines (or Run on a template card) to open the Start a pipeline run modal. Pick a Pipeline template (active templates only, with step counts), a Project, and an optional Default task assignee — leave Unassigned to let the operator or queue assign each task later. Click Launch run and the browser opens /pipelines/runs/<id>. In the screenshot, a two-step release template has just started: step 1 (Run test suite, key step-1, root step) materialized immediately and shows a Queued task badge with an Open task link, while step 2 (Summarize readiness) says Waiting for dependencies — no task yet because it depends on step-1. Each created task is a normal board task titled <Template name> · <Step title> with its prompt, run ID, and step key in the description. Waiting steps materialize as dependencies turn done while the run is active. Later template edits never change started runs, which froze their own snapshot.",
        "image": "/guides/pipelines-sequential-workflows/step-5.webp",
        "imageAlt": "Release readiness pipeline run detail showing Active status, step 1 Ready with Queued task and Open task, and step 2 Waiting",
        "caption": "A run turns a template into real tasks step by step: ready steps get tasks, blocked steps wait.",
        "callouts": [
          "1: Open task opens the real task created for Run test suite.",
          "2: Step 2 is Waiting with no task until step-1 finishes and is marked done."
        ],
        "expectedResult": "You should see the run detail page with an Active badge, a step task link for ready root steps, and Waiting steps without task links for unmet dependencies."
      },
      {
        "title": "Use Workflow builder when you need a visual DAG canvas",
        "body": "For a visual canvas, explicit human approval gates, or upstream result conditions, open Workflow builder (/workflow-dag). It designs parallel fan-out/fan-in workflows that execute through the shared pipeline engine. The screenshot shows a fresh canvas reading No nodes yet — add a task in the inspector to start your DAG. In the Inspector card's ADD NODE panel, enter Title and Description and click Add node. Drag cards on the dotted canvas to arrange them (or focus a card and use arrow keys), and select a node to edit its dependencies, kind, and conditions in the inspector. Use the toolbar's New, Auto-layout, Validate, and Save controls to manage the template, choose a project in the dropdown, and click Run. To tidy /pipelines later, admins can Archive a template (removes it from Active and prevents new runs while keeping existing runs and task history) or Unarchive it from the Archived tab.",
        "image": "/guides/pipelines-sequential-workflows/step-6.webp",
        "imageAlt": "Workflow DAG builder page showing template toolbar, empty DAG canvas, and Inspector add-node form",
        "caption": "Workflow builder offers a visual DAG canvas and shared pipeline engine for complex fan-out workflows.",
        "callouts": [],
        "expectedResult": "You should see added nodes appear on the DAG canvas after clicking Add node and validation feedback when clicking Validate."
      }
    ],
    "faq": [
      {
        "q": "Can non-admin users create pipeline templates?",
        "a": "No. The New pipeline buttons, Edit, and Archive actions on /pipelines only render for users with the admin role. Non-admin operators can still launch runs from active templates via New run or the Run button on a template card."
      },
      {
        "q": "What is the difference between leaving Depends on blank and typing []?",
        "a": "Leaving Depends on blank omits the dependency override: the first step becomes a root step and every later step depends on the previous step (sequential). Typing [] sets an explicit empty list, which makes that step a parallel root with no dependencies regardless of its position in the list."
      },
      {
        "q": "Does Archive delete tasks that a template already created?",
        "a": "No. Archiving removes the template from the active library and prevents new runs from it, but existing runs keep their frozen snapshots and linked task history. You can also restore the template later with Unarchive on the Archived tab."
      },
      {
        "q": "Why is a step Waiting with no task even though the run is active?",
        "a": "A waiting step only materializes a task when the run is active and every step key in its depends_on list has status done. Check that all upstream steps show Done (not just Ready or Running) and that the run itself has not been paused."
      }
    ],
    "relatedSlugs": [
      "pipeline-run-tracking",
      "workflow-dag-builder",
      "schedules-cron-and-intervals",
      "kanban-board-drag-and-statuses"
    ]
  },
  {
    "slug": "pipeline-run-tracking",
    "category": "Automation & pipelines",
    "title": "Track a pipeline run from start to finish",
    "audience": "beginner",
    "summary": "Follow a Mission Control pipeline run step by step: read run and step statuses, use Sync and Refresh, pause, resume, or cancel safely, open linked tasks, and retry failed steps.",
    "keywords": [
      "pipeline run",
      "track run",
      "run status",
      "step timeline",
      "step states",
      "pause run",
      "resume run",
      "cancel run",
      "retry step",
      "sync run",
      "pipeline run detail",
      "frozen template snapshot",
      "run summary",
      "open task",
      "linked task",
      "run progress",
      "waiting dependencies",
      "failed step",
      "cancelled run"
    ],
    "readingMinutes": 7,
    "prerequisites": [
      "A signed-in Mission Control account with access to the run's project (by default at http://localhost:3100 when using make dev or Docker Compose).",
      "An existing pipeline run, launched from Pipelines via New run or a template's Run button."
    ],
    "routesCovered": [
      "/pipelines/runs/[id]",
      "/pipelines",
      "/tasks/[id]",
      "/projects/[id]"
    ],
    "steps": [
      {
        "title": "Open a run from Recent runs or straight after launch",
        "body": "The detail page lives at /pipelines/runs/<id> where <id> is the run's UUID, and its URL pattern in the app is /pipelines/runs/[id]. The easiest way to reach it is from Pipelines (/pipelines): click the Recent runs tab beside Templates (the screenshot shows the Templates tab selected, with Recent runs ready to click). Each row on Recent runs shows the template name, a colored status badge, the project name, a mini progress bar with done/total steps and optional Current: step title text, and how long ago it started; clicking a row opens its detail page (Recent runs loads up to 50 runs). You also land here automatically after clicking Launch run in the Start a pipeline run dialog. Use Back to pipelines at the top-left of the detail page to return to the library. If you open a run ID that does not exist or belongs to a project you cannot access, the page shows a Pipeline run not found card with a Back to pipelines link instead of an error crash.",
        "image": "/guides/pipeline-run-tracking/step-1.webp",
        "imageAlt": "Pipelines page header showing Templates and Recent runs tabs and New run button",
        "caption": "Start on Pipelines and switch to Recent runs, or land on a run right after Launch run.",
        "callouts": [
          "1: Click Recent runs on /pipelines to open the list of pipeline runs."
        ],
        "expectedResult": "You should see a run detail page titled with the template name and a Back to pipelines link above it."
      },
      {
        "title": "Read the status pill, project link, and progress bar",
        "body": "The full-width summary card below the header gives you the health of the whole run at a glance. On the left is the run status badge: Active (blue/cyan tone) while running, Paused (amber) when paused, Completed (teal) when finished, Failed (rose) if a step failed, or Cancelled (neutral gray) if you cancelled it. Beside it is Project: followed by the project name as a link — click it to open that project's detail page (/projects/<id>). On the right are Started and Completed timestamps; Completed shows a dash until the run completes or is cancelled. Below, the progress bar and caption show <done> of <total> steps done (<percent>%). Only steps whose status is Done count toward done steps (skipped steps still count toward total steps, so a cancelled run's percentage reflects completed work rather than jumping to 100%). The page subtitle under the title also repeats a friendly summary like Started just now · 0/2 steps done.",
        "image": "/guides/pipeline-run-tracking/step-2.webp",
        "imageAlt": "Pipeline run status card showing Active badge, project link, start time, and 0 of 2 steps done progress bar",
        "caption": "Run progress tracks steps marked Done out of the total step count in the snapshot.",
        "callouts": [],
        "expectedResult": "You should see a status badge, clickable project link, start timestamp, and progress bar matching the steps currently marked Done."
      },
      {
        "title": "Know when to use Sync, Refresh, or just wait",
        "body": "You rarely need to hammer refresh, because the page automatically re-fetches the run every 4 seconds while its status is Active. That polling stops automatically once a run leaves Active (for example Paused or Completed), so use Refresh to pull a one-time update on a paused run. Refresh re-reads the stored run detail and linked task statuses from the server and updates the screen. Sync does more: it calls the run's sync endpoint and runs server-side reconciliation — matching linked tasks against steps, promoting ready steps that have no task yet, and marking the run failed or completed as appropriate. When Sync succeeds, a green banner says Reconciled step states from linked tasks. Under normal operation, task status changes on the board also trigger server reconciliation automatically through a task status hook; click Sync when you want to be certain the run has reconciled with its tasks right now, or after unusual manual edits. While Sync is running, action buttons disable briefly until it finishes.",
        "image": "/guides/pipeline-run-tracking/step-3.webp",
        "imageAlt": "Pipeline run header showing Sync, Refresh, Pause, and Cancel buttons next to run title",
        "caption": "Refresh re-reads stored state; Sync reconciles steps and tasks on the server.",
        "callouts": [
          "1: Click Sync to reconcile step states from linked tasks immediately.",
          "2: Click Refresh to reload the run view once on demand."
        ],
        "expectedResult": "You should see a green Reconciled step states from linked tasks banner after clicking Sync, and no error alert."
      },
      {
        "title": "Pause, Resume, and Cancel with clear expectations",
        "body": "The run header offers three lifecycle controls depending on status (see the reference card for exact button sets). Pause appears on an active run and opens a confirmation dialog; confirm with Pause run to pause the run. Existing tasks keep running — pausing only blocks creation of new tasks when current work finishes until you resume. On a paused run, the amber Resume button appears and acts immediately without a confirmation dialog: it flips the run back to active and materializes any ready steps right away. Cancel is available for active, paused, and failed runs and opens a danger confirmation; confirm with Cancel run to stop orchestration. Unstarted steps without tasks become Skipped (shown as Skipped — no task created), already-created tasks are left untouched for you to manage on the board, and no new tasks are promoted. Both pause and resume write audit entries, and cancelling sets the Completed timestamp. Once a run is completed or cancelled, Pause, Resume, and Cancel disappear.",
        "image": "/guides/pipeline-run-tracking/step-4.webp",
        "imageAlt": "Dark reference card listing run button visibility and exact Pause and Cancel confirmation text",
        "caption": "Pause and Cancel ask for confirmation; Resume takes effect immediately.",
        "callouts": [],
        "expectedResult": "You should see the confirmation dialog with the exact title above and, after confirming, a green status banner and updated run badge."
      },
      {
        "title": "Decode step states and dependencies in Step timeline",
        "body": "The Step timeline card lists steps in their template position order, numbered from 1. Each card shows the step title, a status pill, an optional gray role-hint tag, Key plus its step key in monospace, and its dependency summary — Root step (no dependencies) or Depends on: followed by the required keys. Step statuses map cleanly to icons and colors: Waiting (gray circle — dependencies unmet or run not active), Ready (amber clock — ready to run or linked to a queued task), Running (blue refresh icon — linked task is in progress), Done (teal check — linked task done), Failed (rose alert triangle — linked task failed), and Skipped (skipped before task creation). Notice in the screenshot that step 1 shows a Ready step pill together with a Queued task badge: Ready is the step's orchestration state, while Queued is the status of its underlying task. Step 2 stays Waiting with a depends-on note until step-1 reaches Done.",
        "image": "/guides/pipeline-run-tracking/step-5.webp",
        "imageAlt": "Step timeline card with Run test suite Ready and queued task and Summarize readiness Waiting",
        "caption": "Read the step badge for orchestration state and the Task badge for the underlying task state.",
        "callouts": [
          "1: A Ready step with a Queued task badge already has its task created and waiting in the queue.",
          "2: Waiting steps show their dependencies and have not created a task yet."
        ],
        "expectedResult": "You should see each step's status badge, key, and dependency line matching the current state of its linked task."
      },
      {
        "title": "Open linked tasks and Retry failed steps",
        "body": "Once a step has materialized, its bottom row shows Task: with a live status badge and an Open task link to /tasks/<task_id>. Click it to inspect the ordinary task: the screenshot shows a real example task detail page from this workspace (a different task than Run test suite) with its Status & workflow buttons, TASK ID, PROJECT, ASSIGNEE, and RUN CONSUMPTION fields. Each pipeline task's description also embeds its Pipeline run ID and Step key near the bottom, so you can trace any task back to its run even from search. Status changes on linked tasks drive step states: in progress marks the step Running, done marks it Done (and completes the run once every step is done or skipped), and failed marks the step Failed — which flips an active run to Failed and pauses further step materialization until fixed. For a failed step, a Retry button appears on the right (as long as the run is not completed or cancelled). Retry creates a fresh task for that step, keeping the old task record, and restores a failed run to Active (if the run is paused, the retry waits as a step until you resume).",
        "image": "/guides/pipeline-run-tracking/step-6.webp",
        "imageAlt": "Task detail header and Status and workflow card showing lifecycle buttons and task metadata",
        "caption": "Open task takes you to a normal task page where agent progress and results live.",
        "callouts": [],
        "expectedResult": "You should see the linked task open on /tasks/<id> in a new view, or after clicking Retry see a Retrying banner and a fresh queued task on the step."
      },
      {
        "title": "Inspect Run summary and the Frozen template snapshot",
        "body": "On the right-hand side of the page (below the timeline on smaller screens), two cards hold reference details that do not change shape as steps progress. The Run summary card lists Template (the snapshot's name), Template ID (a shortened ID in cyan monospace that links back to /pipelines), Done (number of steps marked done), and Total steps. Beneath it is the collapsible Frozen template snapshot card: click its title row to expand the chevron and view the full snapshot JSON, which includes the template's name, description, and complete steps array with every key, title, description, role hint, and dependency list as of launch. The card explicitly notes that this is an immutable copy captured at run start and that later template edits never change this run. When debugging a run, compare a surprising step prompt or dependency against Frozen template snapshot rather than the live template on /pipelines, because someone on your team may have edited or archived the template after this run started.",
        "image": "/guides/pipeline-run-tracking/step-7.webp",
        "imageAlt": "Right sidebar showing Run summary fields and collapsed Frozen template snapshot card",
        "caption": "The frozen snapshot JSON records the exact template definition this run is executing.",
        "callouts": [],
        "expectedResult": "You should see the JSON block expand below Frozen template snapshot showing name, description, and the full steps list."
      }
    ],
    "faq": [
      {
        "q": "Why does a step say Ready while its task badge says Queued?",
        "a": "They describe two layers. The step badge (Waiting, Ready, Running, Done, Failed, Skipped) is the pipeline orchestrator's state for that step. The task badge (queued, in_progress, review, etc.) is the status of the real task created for it. A materialized step whose task is still queued shows step Ready with task status Queued."
      },
      {
        "q": "If I cancel a run, are tasks already in progress cancelled too?",
        "a": "No. Cancelling a run sets unstarted taskless steps to skipped and prevents any new tasks from being promoted, but explicitly leaves already-created tasks untouched. Open those tasks with Open task or on the Task board if you want to reassign, cancel, or finish them individually."
      },
      {
        "q": "What happens to the run when one step fails?",
        "a": "When a linked task fails, reconciliation marks that step Failed and changes an active run to status Failed. Further waiting steps stop materializing tasks while a step is failed. Fix or investigate the cause and click Retry on the failed step to create a fresh task; a failed run returns to active on retry."
      },
      {
        "q": "Is the API endpoint for a run the same as its web URL?",
        "a": "The web page is /pipelines/runs/<id>. The JSON API paths differ slightly: starting a run uses POST /api/mc/pipelines/runs, while reading or controlling an existing run uses /api/mc/pipeline-runs/<id> with /pause, /resume, /cancel, and /sync suffixes."
      }
    ],
    "relatedSlugs": [
      "pipelines-sequential-workflows",
      "workflow-dag-builder",
      "task-detail-page-and-comments",
      "kanban-board-drag-and-statuses"
    ]
  },
  {
    "slug": "workflow-dag-builder",
    "category": "Automation & pipelines",
    "title": "Design branching workflows in Workflow DAG",
    "audience": "beginner",
    "summary": "Build parallel fan-out/fan-in agent workflows on the Workflow DAG canvas, wire dependencies and result conditions, validate away cycles, and run them safely through the shared pipeline engine.",
    "keywords": [
      "workflow dag",
      "branching workflow",
      "fan-out fan-in",
      "DAG builder",
      "task dependencies",
      "approval gate",
      "parallel pipeline",
      "auto-layout",
      "validate DAG",
      "circular dependency",
      "pipeline run",
      "condition on result"
    ],
    "readingMinutes": 6,
    "prerequisites": [
      "Sign in to Mission Control as a human operator with access to at least one project.",
      "Create at least one project so the run project picker has an option to select."
    ],
    "routesCovered": [
      "/workflow-dag",
      "/pipelines",
      "/approvals"
    ],
    "steps": [
      {
        "title": "Open Workflow DAG and start or load a template",
        "body": "Open /workflow-dag (labeled Workflow builder in the left sidebar) to design a DAG — a directed acyclic graph, which simply means steps connected by arrows that never loop back on themselves. The Workflow template dropdown starts on New workflow. Pick a saved template to load its nodes onto the canvas, or click New to clear the board and start fresh. Type a clear name in Template name, such as Parallel release pipeline; if you leave it blank, Mission Control saves it as Untitled workflow. Your workflow is built from nodes (individual steps) and edges (the blue arrows showing which step must finish before another can start).",
        "image": "/guides/workflow-dag-builder/step-1.webp",
        "imageAlt": "Workflow DAG builder header with Workflow template dropdown, Template name field and New button",
        "caption": "The Workflow template picker and Template name box sit above the action toolbar on /workflow-dag.",
        "callouts": [],
        "expectedResult": "You should see the Workflow DAG builder page with New workflow selected, your chosen Template name filled in, and an empty or loaded DAG canvas below."
      },
      {
        "title": "Add task nodes and read the canvas",
        "body": "Use the Inspector on the right to turn steps into nodes. Under the Add node heading, enter a Title (for example, Build artifact or Run unit tests) and an optional Description with the concrete instructions the agent should follow. Press Enter in the Title box or click Add node. Mission Control gives each node a short kebab-case key derived from its title (adding -2, -3 if titles repeat) and spaces cards left to right. New nodes start as Task nodes with no dependencies. On the DAG canvas you can drag cards to tidy the layout, focus a card and press arrow keys to nudge it by 20 pixels, or press Enter or Space on a card to select it.",
        "image": "/guides/workflow-dag-builder/step-2.webp",
        "imageAlt": "Empty dotted DAG canvas beside the Inspector Add node panel with Title and Description labels",
        "caption": "Add nodes in the Inspector while the DAG canvas on the left displays your cards and connecting arrows.",
        "callouts": [],
        "expectedResult": "You should see each new node appear as a card on the dotted canvas with its key, a Task badge, and the note Parallel root (no deps)."
      },
      {
        "title": "Wire dependencies for fan-out and fan-in",
        "body": "Dependencies decide execution order, not visual position on the canvas. Click a node card, then scroll in the Inspector to Depends on and tick the checkboxes of steps that must finish first. Blue arrows are drawn from each prerequisite to the node that depends on it. A node with no dependencies is a parallel root and can start immediately. When one step feeds two independent branches — such as test-unit and test-e2e both depending on build — the workflow fans out into parallel work. When a later step such as release checks both branches in its Depends on list, the workflow fans back in: release only becomes ready after every dependency is done. Keep graphs to 50 nodes or fewer (50 is the hard maximum).",
        "image": "/guides/workflow-dag-builder/step-3.webp",
        "imageAlt": "Code card showing a four-node fan-out fan-in JSON dependency example and its execution waves",
        "caption": "A small fan-out / fan-in spec: two test branches run in parallel after build, and release waits for both.",
        "callouts": [],
        "expectedResult": "You should see blue arrows from build into both test nodes and arrows from both test nodes into release, with release listed as depending on both keys."
      },
      {
        "title": "Add human approval gates and result conditions",
        "body": "Not every step should run automatically. Select a node and change Node kind from Task (agent execution) to Approval (human review gate) to pause the graph until a person approves. The screenshot shows the Approvals queue at /approvals, where pending requests display Approve, Reject and Cancel buttons and every decision is recorded in the audit log. To branch on what an earlier step produced, open Condition on upstream result: choose a Source step (from_step), pick an Operator (contains, equals, or not_contains), and type a Compare value such as APPROVED. That node only runs when the upstream result matches. The from_step must be an upstream ancestor of this node — on a path that already feeds into it through Depends on — or validation fails.",
        "image": "/guides/workflow-dag-builder/step-4.webp",
        "imageAlt": "Pending approval requests in the Approvals inbox with Approve, Reject and Cancel buttons",
        "caption": "Human decisions for approval gates happen in the Approvals queue, where every choice is audited.",
        "callouts": [],
        "expectedResult": "You should see the selected card show an Approval pill when its kind is set to Approval, and its card line read If <key> <operator> \"<value>\" when a condition is saved."
      },
      {
        "title": "Validate and fix common beginner mistakes",
        "body": "Click Validate in the toolbar before saving. Mission Control checks the graph both in your browser and on the server, then reports either a confirmation with node and level counts or a list of specific errors. The most common beginner mistake is a circular dependency — for example, node A depends on B while B depends on A, so neither can ever go first. If you see a cycle error, select one of the named nodes and untick the checkbox pointing backward in Depends on. Other frequent errors are an empty node title, a node depending on itself, more than 50 nodes, or a condition from_step that is not an upstream ancestor. Click Remove node to delete a selected card (which also strips its key from other nodes' dependencies), and click Auto-layout after editing to re-space cards into clean dependency columns.",
        "image": "/guides/workflow-dag-builder/step-5.webp",
        "imageAlt": "Terminal card listing sample Validate error messages for cycles, self-dependencies and bad conditions",
        "caption": "Validate catches cycles, self-dependencies and non-ancestor conditions before you save or run.",
        "callouts": [],
        "expectedResult": "You should see either a blue confirmation reading Valid DAG with node and level counts, or a red list naming the exact problems to fix."
      },
      {
        "title": "Save, run and track steps in execution order",
        "body": "Pick a target project from the dropdown beside Run, then click Run. Run automatically saves a valid DAG first, starts a run through the shared pipeline engine, and turns ready steps into ordinary Mission Control tasks. Only steps whose dependencies are all done become ready — downstream steps wait their turn. Below the canvas, the Live run status card polls every 3 seconds while a run is active and shows each step's status badge plus a Task → link to open its task. Click Load latest run to reopen the most recent run. After a manual Save you also get an Open in Pipelines → link to manage the template on /pipelines. The screenshot shows a run's Step timeline where a root step is Ready and downstream steps wait on dependencies.",
        "image": "/guides/workflow-dag-builder/step-6.webp",
        "imageAlt": "Pipeline run Step timeline showing a ready root step with Queued task and a Run summary panel",
        "caption": "In a run Step timeline, steps become tasks only when their dependencies are done and the run is active.",
        "callouts": [],
        "expectedResult": "You should see the run start after saving and the step list update as root steps become ready and dependent steps move from waiting to queued or running."
      }
    ],
    "faq": [
      {
        "q": "Why is the Run button greyed out?",
        "a": "Run needs both a selected project in the dropdown next to it and at least one node on the canvas. Add a node with Add node and choose a project, and Run enables and validates-and-saves before starting."
      },
      {
        "q": "Does dragging a card change when the step runs?",
        "a": "No. Dragging or nudging with arrow keys only changes the card position for readability. Execution order comes strictly from the Depends on checkboxes, which define the DAG edges."
      },
      {
        "q": "What happens if two nodes have the same title?",
        "a": "Each node gets a slug-style key from its title; if that key is already taken, Mission Control appends -2, -3 and so on. Depends on checkboxes and conditions use the unique key shown on each card."
      },
      {
        "q": "Can a workflow loop back for an automatic retry?",
        "a": "Not inside one DAG. Circular loops are rejected by Validate because a directed acyclic graph cannot contain cycles. Model a retry as a fresh run or design a separate follow-up workflow."
      }
    ],
    "relatedSlugs": [
      "pipelines-sequential-workflows",
      "pipeline-run-tracking",
      "approvals-human-in-the-loop",
      "schedules-cron-and-intervals"
    ]
  },
  {
    "slug": "git-workflows-pr-automation",
    "category": "Automation & pipelines",
    "title": "Automate issue-to-PR work with Git workflows",
    "audience": "beginner",
    "summary": "Configure Sandboxed Issue → PR → CI on /git-workflows: enable the server opt-in, prepare isolated git worktrees, run coding CLIs safely, and open draft PRs behind human review.",
    "keywords": [
      "git workflows",
      "issue to PR",
      "draft PR automation",
      "git worktree",
      "FMC_GIT_WORKSPACE_ROOT",
      "FMC_GIT_WORKFLOW_ENABLED",
      "FMC_GIT_PUSH_ENABLED",
      "sandboxed CLI runs",
      "server-only token",
      "refresh CI",
      "external issue import",
      "human review gate"
    ],
    "readingMinutes": 8,
    "prerequisites": [
      "Operator access to the environment variables of the Mission Control API server so you can set env flags and restart it.",
      "At least one initialized git repository cloned into a folder on the server.",
      "The coding CLI you plan to run (claude, codex or hermes) installed on the server PATH and already signed in for that server user."
    ],
    "routesCovered": [
      "/git-workflows",
      "/settings/integrations/issues"
    ],
    "steps": [
      {
        "title": "Open Sandboxed Issue → PR → CI and read the security card",
        "body": "Open /git-workflows, titled Sandboxed Issue → PR → CI, to automate the path from a Mission Control task to reviewed code changes on GitHub. Click Refresh in the top right to reload status at any time. The Server security model card is the source of truth: in the screenshot it carries an amber Disabled badge and a warning that Git workflows are disabled on this server. That is normal out of the box — the feature is strictly opt-in so nothing touches your repositories until an operator deliberately turns it on. Even before enabling, the card lists the four safety rules: agents get HTTP 403 on management routes, tokens stay server-only, worktrees live under .mc-worktrees on task branches only, and push is off by default with draft PRs only and a mandatory human review gate.",
        "image": "/guides/git-workflows-pr-automation/step-1.webp",
        "imageAlt": "Sandboxed Issue to PR to CI page header with Disabled Server security model banner and opt-in notice",
        "caption": "A fresh server shows Disabled until an operator opts in via environment variables and restarts.",
        "callouts": [],
        "expectedResult": "You should see the Sandboxed Issue → PR → CI heading, a Refresh button and the Server security model card showing the current Enabled or Disabled badge."
      },
      {
        "title": "Enable Git workflows on the server and set the workspace root",
        "body": "An operator sets the environment variables shown in the terminal card in the environment that starts the API server, then restarts that server so the new environment is loaded. FMC_GIT_WORKFLOW_ENABLED=true is the master switch. FMC_GIT_WORKSPACE_ROOT must point to an existing folder on the server that holds your repository clones as direct child folders, each with its own .git directory — Mission Control lists those folders as suggestions in the Repository name field. Return to /git-workflows and click Refresh until the badge changes to Enabled and the summary line shows Workspace configured: yes. Push stays off unless you also set FMC_GIT_PUSH_ENABLED=true, so you can run everything locally first. Never put real token values into commands you share or screenshot.",
        "image": "/guides/git-workflows-pr-automation/step-2.webp",
        "imageAlt": "Terminal card with export commands for FMC_GIT_WORKFLOW_ENABLED, workspace root and optional push settings",
        "caption": "Opt-in requires both FMC_GIT_WORKFLOW_ENABLED=true and a valid FMC_GIT_WORKSPACE_ROOT folder on the API server.",
        "callouts": [],
        "expectedResult": "You should see the Server security model badge switch from Disabled to Enabled and Workspace configured change from no to yes after restarting and clicking Refresh."
      },
      {
        "title": "Keep credentials on the server and link source issues",
        "body": "Mission Control treats browser input as untrusted for credentials. The screenshot shows the Operator setup card on /settings/integrations/issues (External issue import) stating the rule plainly: credentials and opt-in flags live on the API server, never in browser storage or form fields, and you must never paste tokens into the UI. /git-workflows follows the same rule — it has no token field. Instead, the server reads GITHUB_TOKEN (or GH_TOKEN) from its own environment and reports GitHub token configured: yes without revealing the value. For issue-to-PR traceability, optional External issue import (enabled separately with FMC_ISSUES_SYNC_ENABLED=true) imports GitHub issues as tasks with a [external-ref:owner/repo#123] marker in the description; Prepare detects that marker and stores it as the item's external_ref.",
        "image": "/guides/git-workflows-pr-automation/step-3.webp",
        "imageAlt": "Operator setup server-environment-only card warning never to paste tokens into any browser form",
        "caption": "Credential policy card: tokens belong in the server environment, never in Mission Control browser forms.",
        "callouts": [],
        "expectedResult": "You should see GitHub token configured on the Server security model card reflect the server environment while no token input box exists anywhere on the page."
      },
      {
        "title": "Fill in the Prepare isolated worktree form",
        "body": "Once enabled, use the Prepare isolated worktree card to bind a task to a repository. In the Task dropdown choose the Mission Control task to work on (the page loads up to 100 tasks). In Repository name type the simple folder name of the repo inside FMC_GIT_WORKSPACE_ROOT — use letters, digits, dots, underscores or hyphens with no slashes and no .. segments. When matching git repos exist under the workspace root, an Available hint appears under the field with ready-to-use names. In GitHub owner/repo (optional) type owner/repo (also without ..); you can leave it blank for local-only runs, but you will need it later to click Draft PR or Refresh CI. The form targets branch main by default (base_branch in the API) and that branch must exist locally or on origin.",
        "image": "/guides/git-workflows-pr-automation/step-4.webp",
        "imageAlt": "Prepare isolated worktree form with Task dropdown, Repository name and GitHub owner/repo inputs",
        "caption": "Pick a task and simple repository folder name; owner/repo is optional until you open a draft PR.",
        "callouts": [],
        "expectedResult": "You should see the Task, Repository name and GitHub owner/repo fields enabled once workflows are enabled, ready for the Prepare button."
      },
      {
        "title": "Click Prepare and understand isolated worktrees and cards",
        "body": "Clicking Prepare sends a request to /api/mc/git-workflow/prepare (human users only). The server double-checks that the repository path really sits inside FMC_GIT_WORKSPACE_ROOT and creates a separate git worktree in the hidden .mc-worktrees subfolder, named after the first 12 characters of the task ID, on branch mc/task-… using the task ID prefix. Preparing the same task a second time reuses the existing item instead of duplicating it. Git itself runs without a shell and with terminal password prompts disabled. When enabled with no items yet, the empty panel invites you to prepare a worktree. Each created card shows the task title, branch tag, status badge (starting at Prepared), a CI badge, a collapsible CLI output section and action buttons.",
        "image": "/guides/git-workflows-pr-automation/step-5.webp",
        "imageAlt": "Branch naming hint, Prepare button and empty No Git workflow items yet state panel",
        "caption": "Preparing creates branch mc/task-… inside .mc-worktrees; one work item is tracked per task.",
        "callouts": [],
        "expectedResult": "You should see a notice reading Isolated worktree prepared. and a new work item card appear in place of the No Git workflow items yet empty state."
      },
      {
        "title": "Run a coding CLI inside the sandbox and land in review",
        "body": "On a work item card, pick a tool in the small dropdown — claude (the default), codex or hermes — and click Run (the card posts tool to /execute). The CLI program must already be installed on the server PATH and signed in through its normal config files under HOME, because the child process receives a strict environment allowlist (PATH, HOME, USER, LANG, TMPDIR and XDG config/cache paths only) — never GITHUB_TOKEN, GH_TOKEN or FMC_* variables. The run happens inside the worktree directory in its own process group with a default 600-second timeout that kills the whole group on expiry. The prompt instructs the CLI to commit on its branch and never push, merge into main or edit outside the worktree. Mission Control then auto-commits any leftover changes on the task branch, saves redacted output (secrets replaced with [REDACTED]) and diff stats to the task, and moves the task to human review.",
        "image": "/guides/git-workflows-pr-automation/step-6.webp",
        "imageAlt": "Terminal card showing worktree layout, child CLI environment allowlist and execute API example",
        "caption": "Child CLIs get an allowlisted environment, a confined worktree directory and a hard timeout.",
        "callouts": [],
        "expectedResult": "You should see the card status move from Executing to In review on a clean exit (task moved to Review), or to Error with a red message if the CLI failed or timed out."
      },
      {
        "title": "Open a draft PR, check CI and clean up worktrees",
        "body": "After reviewing a run, click Draft PR to publish it for human review — it never merges. This button only enables when push is enabled on the server (FMC_GIT_PUSH_ENABLED=true plus GITHUB_TOKEN or GH_TOKEN), owner/repo is filled on the item, the repository origin is an https://github.com/ remote, and the item has finished a run into review (or a later PR/CI state). Hover over a disabled Draft PR button to see which condition is missing. Pushing passes the token through a temporary git config header environment variable rather than command arguments or on-disk config files, and opens a draft pull request titled [MC] <task title>. Click Refresh CI to poll GitHub check runs for the commit: badges move between CI: pending, running, failed and passed. Use Delete to remove the work item and its worktree once finished — Delete is disabled while a run is executing.",
        "image": "/guides/git-workflows-pr-automation/step-7.webp",
        "imageAlt": "Terminal card with curl examples for open-pr, refresh-ci and delete work item endpoints",
        "caption": "Draft PR and CI actions stay behind server push policy, owner/repo and the review gate.",
        "callouts": [],
        "expectedResult": "You should see a Draft PR link with its PR number appear on the card after opening one, and the CI badge update to CI: pending and then a final result as checks run."
      }
    ],
    "faq": [
      {
        "q": "Why do agents get 403 errors on Git workflow endpoints?",
        "a": "All management routes for preparing, running, opening PRs, refreshing CI and deleting require a signed-in human user. Agent tokens are rejected with 403 so repository automation stays under human control."
      },
      {
        "q": "Why is Draft PR still disabled after a run finishes?",
        "a": "It needs push enabled on the server (FMC_GIT_PUSH_ENABLED=true plus a GITHUB_TOKEN or GH_TOKEN), owner/repo set on the item, and a status of In review or later PR/CI states. Hovering the disabled button shows the exact reason."
      },
      {
        "q": "Can this automation merge code into main by itself?",
        "a": "No. Merging is never automated. The CLI prompt forbids merging or pushing on its own, the server only pushes the mc/task-… branch when you open a draft PR, and every PR is opened as a draft requiring human review."
      },
      {
        "q": "Does a run modify my normal working checkout?",
        "a": "No. Work happens in a separate git worktree under .mc-worktrees with its own task branch. Your main checkout and its working tree remain untouched, and Delete cleans up the isolated worktree afterwards."
      }
    ],
    "relatedSlugs": [
      "external-issues-import",
      "reviews-completion-receipts",
      "approvals-human-in-the-loop",
      "configure-projects-and-repos",
      "security-prompt-guard"
    ]
  },
  {
    "slug": "knowledge-docs-and-search",
    "category": "Knowledge & memory",
    "title": "Add team knowledge and find it instantly",
    "audience": "beginner",
    "summary": "Create Markdown knowledge documents on /knowledge, choose human-only global or agent-visible project scope, search with ranked keyword search, and understand how agents read and write docs.",
    "keywords": [
      "knowledge base",
      "knowledge documents",
      "team runbook",
      "markdown docs",
      "keyword search",
      "FTS5 search",
      "bm25 ranking",
      "project scope",
      "global documents",
      "search_knowledge",
      "relationship graph",
      "agent knowledge"
    ],
    "readingMinutes": 7,
    "prerequisites": [
      "Sign in as a human user with access to Mission Control.",
      "Create a project first if you want your document to be visible to project-member agents."
    ],
    "routesCovered": [
      "/knowledge"
    ],
    "steps": [
      {
        "title": "Open Knowledge and choose between the two tabs",
        "body": "Open /knowledge to manage your team's reference documents — runbooks, architecture notes, onboarding guides, policies and postmortems written in Markdown. The Documents tab (selected by default) is your document library, and the Relationship graph tab maps how documents, memories, projects and skills connect to each other. In the header, Refresh reloads the active view and the cyan New document button opens a blank creation pane on the right side of the screen. You can also click the outlined New document button inside the left Documents list or the New document button in the center of the empty detail pane. The left card header shows a count such as 0 visible so you always know how many documents match your current project filter and search box (up to 50 are listed at a time).",
        "image": "/guides/knowledge-docs-and-search/step-1.webp",
        "imageAlt": "Knowledge page header with Refresh and New document buttons, Documents and Relationship graph tabs",
        "caption": "Knowledge opens on the Documents tab; the Relationship graph tab is one click away.",
        "callouts": [],
        "expectedResult": "You should see the Knowledge page with the Documents tab highlighted, the search and project filter card on the left, and the document detail pane on the right."
      },
      {
        "title": "Set Title, Project scope and Tags (who can read it)",
        "body": "In the New knowledge document pane, start with Title (required, up to 200 characters) — pick a specific, searchable title such as Canary rollback runbook rather than a generic name. Next set Project scope carefully: the default Global (all users) is visible to every human user who signs in, but global documents are visible to human users only. Agents never see or search global documents. If you want agents to use the document, choose a specific project from the dropdown — agents who are members of that project can read and search it. Finally add optional Tags, separated by commas (up to 10 tags, 40 characters each) such as ops, architecture, runbook. Note that Project scope is chosen only at creation time: after saving, the Edit form hides the scope selector and changes title, tags and body only.",
        "image": "/guides/knowledge-docs-and-search/step-2.webp",
        "imageAlt": "New knowledge document form showing Title input, Project scope dropdown and Tags input",
        "caption": "Scope decides readership: Global is human-only; a project-scoped document can be read by member agents.",
        "callouts": [],
        "expectedResult": "You should see Title and Tags fields plus Project scope set to Global (all users) with the hint Global documents are visible to human users only."
      },
      {
        "title": "Write the Markdown body and save your document",
        "body": "Scroll inside the creation pane below Tags to find Body (Markdown) (required) — the screenshot shows the full Knowledge view with this large editor under the title and tags fields. Write clean, structured Markdown with short sections, checklists and commands agents or teammates can copy. Both title and body must be non-blank or Mission Control stops with the message Title and body are required. Because the editor is 16 rows tall, the Save row sits below the bottom of a 900-pixel window — scroll the page down to click Save (or Cancel to discard changes, or Close at the top of the pane). Clicking Save sends the document to the server and immediately adds it to the full-text search index. Saved documents open in a reader view with a scope badge (Global or the project name), tag pills, an Updated timestamp with author type, and Edit and Delete buttons.",
        "image": "/guides/knowledge-docs-and-search/step-3.webp",
        "imageAlt": "Full Knowledge page with New knowledge document pane open showing Title, Scope, Tags and Body editor",
        "caption": "Fill Body (Markdown), then scroll below the 16-row editor to reach the Save and Cancel buttons.",
        "callouts": [],
        "expectedResult": "You should see your saved document in the left list with its scope and tag badges, and its Markdown body in the right pane with an Edit button in the top-right corner."
      },
      {
        "title": "Search titles and body with ranked keyword search",
        "body": "Once you have saved documents, use the Search titles and body… box in the left card to find them fast. Searching starts automatically after you pause typing for about a quarter second (250 milliseconds) and calls the ranked search endpoint /api/mc/knowledge/search; clearing the box returns to the normal list. Keyword search uses SQLite FTS5 with bm25() ranking over indexed titles and bodies (falling back to a simple text match if the FTS index is unavailable). Query words are matched as prefixes and combined with OR, so partial words like rollback can match rolling back and a document does not have to contain every single word — stronger matches simply rank higher. Narrow results anytime with the project dropdown above the search box (All projects or one project). Results show a snippet around the matching text plus tags; click a card to read it on the right. When nothing matches you will see the empty No knowledge documents found. state pictured here.",
        "image": "/guides/knowledge-docs-and-search/step-4.webp",
        "imageAlt": "Documents list card with project filter dropdown, Search titles and body input and empty state",
        "caption": "Type in Search titles and body to run debounced FTS5 keyword search ranked by relevance.",
        "callouts": [],
        "expectedResult": "You should see matching document cards replace No knowledge documents found. within a fraction of a second, with a text snippet and tag badges on each card."
      },
      {
        "title": "See how agents find and contribute knowledge",
        "body": "Agents do not open browser pages — they search knowledge through the API or MCP tools. An agent token with the tasks:read scope can call GET /api/mc/knowledge/search?q=... or use the MCP tool search_knowledge, which runs the same FTS5 ranked search and returns titles, snippets, tags and Markdown bodies. Agent visibility is strictly scoped: agents only receive documents in projects they belong to, never global documents. Agents that also hold the tasks:write scope can create new documents (and agents are always required to supply a project_id inside a project they belong to — creating global documents as an agent is rejected with 403). On edit or delete, an agent may only change documents it created itself, while human users can edit or delete any visible document. The terminal card shows equivalent curl calls using placeholder variables ($API, $AGENT_TOKEN, $PROJECT_ID) so you never paste real tokens into shared notes.",
        "image": "/guides/knowledge-docs-and-search/step-5.webp",
        "imageAlt": "Terminal card with curl examples for agent knowledge search and project-scoped document creation",
        "caption": "Agents use FTS5 search or the search_knowledge MCP tool and only see member-project documents.",
        "callouts": [],
        "expectedResult": "You should see project-scoped documents you write for agents appear in search results for member agents, while Global documents stay human-only."
      },
      {
        "title": "Explore the Relationship graph and keep documents tidy",
        "body": "For visual exploration, switch to the Relationship graph tab. It draws Projects, Documents, Memories and Skills as color-coded nodes connected by lines showing how items belong together. Click any node to highlight its direct connections and show a detail card underneath; document nodes offer an Open document button that jumps straight into that document in the Documents tab. Use Clear selection to reset highlights or Reload graph to pull fresh data. For ongoing maintenance, Edit in the reader view updates the title, tags or Markdown body and re-indexes search automatically (as does the PATCH call shown in the terminal card). Deleting a document — either with Delete in the reader or via the API — permanently removes it and strips it from the search index. There is no archive state for knowledge documents, so prefer editing outdated runbooks in place (adding a dated note when behavior changes) rather than leaving stale duplicates behind.",
        "image": "/guides/knowledge-docs-and-search/step-6.webp",
        "imageAlt": "Terminal card showing knowledge-graph API call plus PATCH update and DELETE examples",
        "caption": "The Relationship graph tab is backed by /api/mc/knowledge-graph; PATCH edits and DELETE clean up stay indexed.",
        "callouts": [],
        "expectedResult": "You should see nodes and edges when the Relationship graph tab loads, and updated or removed titles reflected in keyword search right after saving or deleting."
      }
    ],
    "faq": [
      {
        "q": "Why can an agent find my project document but not a Global document?",
        "a": "That is the built-in visibility rule: Global (all users) documents are for human users only. Agents can only read and search documents assigned to a project they belong to. Create a project-scoped copy to share a reference with agents."
      },
      {
        "q": "Can I move an existing document from Global to a project after saving?",
        "a": "Not in the Edit form — Project scope only appears when creating a new document, and updates send title, body_markdown and tags only. Create a new document in the target project and delete the old one to move it."
      },
      {
        "q": "How do agents search documents without using the web page?",
        "a": "With the tasks:read scope, agents call GET /api/mc/knowledge/search?q=... over HTTP or invoke the search_knowledge MCP tool, both of which run FTS5 ranked search with snippets scoped to their member projects."
      },
      {
        "q": "Does keyword search require every word in my query to match?",
        "a": "No. Search terms are tokenized (up to 12 terms) into prefix matches joined with OR, and SQLite FTS5 bm25() ranks documents so those matching the strongest, most relevant terms rise to the top."
      }
    ],
    "relatedSlugs": [
      "memory-workspace-notes",
      "hybrid-retrieval-ranked-search",
      "mcp-server-access-and-tokens",
      "skills-create-and-govern",
      "global-search-power-tips"
    ]
  },
  {
    "slug": "memory-workspace-notes",
    "category": "Knowledge & memory",
    "title": "Store and curate shared workspace Memory",
    "audience": "beginner",
    "summary": "Save short facts, preferences and decisions as workspace Memory on /memory, choose the right scope, preview the exact agent context block, and prune stale entries with pin, archive or edit.",
    "keywords": [
      "workspace memory",
      "agent memory",
      "context block",
      "agent context preview",
      "memory scope",
      "global memory",
      "project memory",
      "pin memory",
      "archive memory",
      "memory preferences",
      "knowledge vs memory",
      "curate memories"
    ],
    "readingMinutes": 7,
    "prerequisites": [
      "Sign in to Mission Control as a human user.",
      "Create a project if you want project-scoped memory options in the Scope dropdowns."
    ],
    "routesCovered": [
      "/memory",
      "/knowledge"
    ],
    "steps": [
      {
        "title": "Open Memory and choose the right kind and filter",
        "body": "Open /memory to curate the short, durable notes Mission Control keeps for your agents. At the top you will find Refresh and a cyan New memory button. Below that, a filter card lets you slice the list four ways. The kind pills narrow by category: All shows everything, while Preferences are standing style rules (like concise replies or strict TypeScript), Decisions are settled choices agents must respect without relitigating, Facts are verified details about architecture or constraints, and Context holds background goals, stakeholders or terminology. The Scope dropdown filters by All scopes, Workspace-wide (global) or one specific project. Search content runs a case-insensitive text match (it waits 300ms after typing, or press Enter to apply immediately), and Show archived reveals items you previously shelved. The count line above the list reads Showing X live memories (Y total).",
        "image": "/guides/memory-workspace-notes/step-1.webp",
        "imageAlt": "Memory page header with New memory button, kind filter pills, Scope and Search content filters",
        "caption": "Filter memories by kind pill, scope, search text or archived state before editing or adding notes.",
        "callouts": [],
        "expectedResult": "You should see the Memory filter card with All selected, the Scope dropdown set to All scopes, an unchecked Show archived box and the memory count line below."
      },
      {
        "title": "Create a memory in the New memory dialog",
        "body": "Click New memory (top right or inside the empty list) to open the creation dialog. Pick a Kind — Preference, Decision, Fact or Context — noting the one-line hint beneath the dropdown. If you had a kind filter pill active before clicking, the dialog preselects that kind; otherwise it defaults to Fact. Next set Scope: Workspace-wide (global) applies to every project, while Project: <name> limits the note to one project (preselected if you were already filtering to that project). Write one clear, self-contained idea in Content (required, 1 to 2,000 characters — a live counter shows n / 2,000 and Add memory stays disabled until valid). Optionally add up to 10 comma-separated Tags (40 characters each) and tick Pin this memory to place it first within its section. Click Add memory to save; you will get a confirmation notice and the new note appears in the list and the context preview.",
        "image": "/guides/memory-workspace-notes/step-2.webp",
        "imageAlt": "Terminal card summarizing New memory dialog fields and a POST /api/mc/memory example",
        "caption": "Each memory holds one self-contained fact, preference or decision up to 2,000 characters.",
        "callouts": [],
        "expectedResult": "You should see the dialog close, the notice Memory added to workspace context. appear, and your new card listed with its kind badge, tags and scope label."
      },
      {
        "title": "Decide between workspace Memory and a knowledge document",
        "body": "A simple rule of thumb: save short rules that should always be in front of the agent as Memory, and longer reference material the agent looks up on demand as a Knowledge document on /knowledge (shown in the screenshot). Memory content is injected directly into agent context blocks — great for a three-line coding style rule, a settled architecture decision or a single environment fact. If you write long step-by-step runbooks or large Markdown guides into Memory, they quickly crowd out other notes because the context block is capped at 2,000 characters total. Knowledge documents have no 2,000-character context budget; agents search them by keyword with FTS5 or the search_knowledge MCP tool. Also watch the word global: a global memory is included in every project's context block (so reserve it for cross-project rules), whereas a Global knowledge document is only visible to human users and never shown to agents.",
        "image": "/guides/memory-workspace-notes/step-3.webp",
        "imageAlt": "Knowledge page header and tabs shown for comparison with workspace Memory",
        "caption": "Use Memory for always-on short rules; use Knowledge (/knowledge) for long runbooks agents search on demand.",
        "callouts": [],
        "expectedResult": "You should be able to sort any new note into either a short Memory item under 2,000 characters or a longer Knowledge document without overloading the context block."
      },
      {
        "title": "Verify what agents receive in Agent context preview",
        "body": "The right-hand Agent context preview panel shows the exact context_text injected into agent runs — it is the single best way to check your curation. Use the Project context dropdown to switch between Workspace-wide (global only) (only global memories, so project notes never leak across projects) and <Project name> (global + project) (global memories plus that project's notes). Mission Control builds the block with sections in a fixed order — PREFERENCES:, DECISIONS:, FACTS:, then CONTEXT: — omitting empty sections. Inside each section, pinned memories come first, then oldest entries first, each flattened to a one-line bullet. The whole block is capped at 2,000 characters: entries that do not fit are left out, and the last item that partially fits is trimmed cleanly at a word boundary with an ellipsis. Above the preview text, a counter shows how many memories and characters are included. Click Refresh after external API changes if you want to force a fresh preview.",
        "image": "/guides/memory-workspace-notes/step-4.webp",
        "imageAlt": "Memory empty list state on the left and Agent context preview card with Project context dropdown on the right",
        "caption": "Agent context preview displays the exact context_text block and its memory and character counts.",
        "callouts": [],
        "expectedResult": "You should see the Project context dropdown and, once matching live memories exist, the count line (such as 3 memories · 420 chars) above the formatted context_text block."
      },
      {
        "title": "Understand how agents read and write memory via API and MCP",
        "body": "Humans usually curate in the browser, while agents read memory programmatically. The REST list endpoint GET /api/mc/memory requires the messages:read scope and supports kind, project_id, q, archived and limit parameters (returning pinned items first, then most recently updated). Reading the formatted context block at GET /api/mc/memory/context works for agents holding either messages:read or tasks:read scope. Through MCP tools, agents call read_memory (needs tasks:read) to list project-scoped memory entries — restricted to their member projects — and write_memory (needs tasks:write) to add a new memory, which always requires a project_id and stores its source as agent:<id>. Human-created entries record a user email source instead, visible on each card's timestamp line. If agents call the REST endpoints directly to create or edit, they need messages:write, cannot create global memories, and can only edit project-scoped memories they created themselves.",
        "image": "/guides/memory-workspace-notes/step-5.webp",
        "imageAlt": "Terminal card with GET examples for listing memories and fetching context plus MCP scope notes",
        "caption": "REST and MCP both enforce read/write scopes and keep agent-authored notes project-scoped.",
        "callouts": [],
        "expectedResult": "You should see memory cards display their origin (for example user:... or agent:...) next to the last-updated time in the top-right of each card."
      },
      {
        "title": "Edit, pin, archive or delete stale entries safely",
        "body": "Every memory card has four small action buttons. Pin (or Unpin on a pinned card) toggles whether the note rises to the top of its context section and list. Edit opens the Edit memory dialog pre-filled with the current values — change Content, Kind, Scope, Tags or the Pin this memory checkbox and click Save changes (Cancel leaves it untouched). Archive shelves a note immediately and excludes it from agent context without deleting it; a confirmation notice explains it is excluded from context. Archived notes disappear from the normal list — tick Show archived in the filter card to bring them back into view and click Restore on a card to return it to live context. Use Delete only for truly obsolete notes: it opens a confirmation dialog titled Delete memory? warning that removal is permanent, with a Delete memory button to confirm. A monthly sweep where you archive superseded decisions (and search with Search content to find duplicates) keeps context blocks lean and trustworthy.",
        "image": "/guides/memory-workspace-notes/step-6.webp",
        "imageAlt": "Terminal card with PATCH examples for pinning and archiving plus a DELETE call",
        "caption": "Prefer Archive over Delete for stale notes so you can Restore them later with Show archived.",
        "callouts": [],
        "expectedResult": "You should see archived cards disappear when Show archived is unchecked and reappear with an Archived badge and Restore button when you tick Show archived."
      }
    ],
    "faq": [
      {
        "q": "Should I archive a memory or delete it when it goes stale?",
        "a": "Archive it first. Archiving immediately removes the note from agent context blocks while keeping it stored. You can find it again by ticking Show archived and click Restore anytime. Use Delete only for notes you never want back."
      },
      {
        "q": "Why is a pinned memory still missing from Agent context preview?",
        "a": "Check that the note is not archived and matches the Project context dropdown selection — Workspace-wide (global only) excludes project-scoped memories. Also remember the whole context block is capped at 2,000 characters, filled section by section."
      },
      {
        "q": "Are global memories the same as global knowledge documents?",
        "a": "No. Global (Workspace-wide) memories are included in context blocks for every project. Global knowledge documents on /knowledge are the opposite: they are only visible to human users and are never returned to agents."
      },
      {
        "q": "Can an agent save its own memory notes?",
        "a": "Yes, within limits. Via the write_memory MCP tool an agent with tasks:write scope and project membership can add project-scoped memories (never global ones). Editing through REST requires messages:write and agents can only edit project-scoped memories they created."
      }
    ],
    "relatedSlugs": [
      "knowledge-docs-and-search",
      "hybrid-retrieval-ranked-search",
      "mcp-server-access-and-tokens",
      "agent-detail-and-token-safety"
    ]
  },
  {
    "slug": "hybrid-retrieval-ranked-search",
    "category": "Knowledge & memory",
    "title": "Improve agent recall with Hybrid retrieval",
    "audience": "beginner",
    "summary": "Use Hybrid retrieval on /retrieval to blend SQLite FTS5 keyword ranking with local 256-d vector embeddings, tune Mode and Vector weight, test queries and read scores.",
    "keywords": [
      "hybrid retrieval",
      "hybrid search",
      "SQLite FTS5",
      "keyword ranking",
      "bm25",
      "vector search",
      "feature hashing",
      "vector weight",
      "semantic recall",
      "rebuild index",
      "agent recall",
      "local embeddings"
    ],
    "readingMinutes": 7,
    "prerequisites": [
      "Sign in to Mission Control as a user or agent that has access to at least one project.",
      "Have at least a few live memories or knowledge documents saved so search has content to rank."
    ],
    "routesCovered": [
      "/retrieval",
      "/memory",
      "/knowledge"
    ],
    "steps": [
      {
        "title": "Understand what Hybrid retrieval combines",
        "body": "Open /retrieval (labeled Hybrid search in the left sidebar) to search both workspace memories and knowledge documents from one box. The name Hybrid means the page blends two complementary signals for every query. The first is SQLite FTS5 keyword ranking: classic exact-term matching (with Porter stemming and prefix terms) where titles carry ten times the weight of body text and results are scored with bm25() normalized from 0 to 1 so the strongest keyword match scores 1.0. The second is vector embeddings: numerical fingerprints of meaning-like word overlap. Here embeddings are deterministic 256-d local feature-hashing vectors computed on the server itself from words, four-character fragments and adjacent word pairs — no external provider key, model download or network call is needed. Because both signals run locally, hybrid recall works immediately on any self-hosted install.",
        "image": "/guides/hybrid-retrieval-ranked-search/step-1.webp",
        "imageAlt": "Hybrid retrieval header and search card explaining SQLite FTS5 and local 256-d feature-hashing vectors",
        "caption": "Hybrid retrieval merges FTS5 keyword scores with local 256-d vector similarity — no external calls.",
        "callouts": [],
        "expectedResult": "You should see the Hybrid retrieval heading and the Search workspace memory & knowledge card noting deterministic 256-d vectors with zero network calls."
      },
      {
        "title": "Set Query, Mode, Vector weight, Project and Source",
        "body": "All the controls you need sit inside the Search workspace memory & knowledge card. Type your question or keywords into Query (up to 300 characters) and press Enter or click the cyan Search button. Leave Mode on Hybrid (default) for blended results, or switch to Keyword FTS5 (strict lexical matching — only items with keyword hits are kept) or Vector only (cosine-similarity matches, keeping only items above a 0.05 similarity floor). The Vector weight slider runs from 0.0 to 1.0 in 0.1 steps (default 0.5) and only moves in Hybrid mode: final score = (1 − weight) × FTS score + weight × vector score. Use Project (All accessible projects or one project) and Source (All sources, Memory or Knowledge) to narrow where the search looks. Below the buttons, the blue status strip shows index readiness before a search and Found N results in <mode> mode afterwards.",
        "image": "/guides/hybrid-retrieval-ranked-search/step-2.webp",
        "imageAlt": "Search form with Query input, Mode dropdown, Vector weight slider, Project and Source dropdowns and Search button",
        "caption": "Mode, Vector weight, Project and Source shape every query; press Enter or click Search to run it.",
        "callouts": [],
        "expectedResult": "You should see the Mode dropdown set to Hybrid (default), Vector weight showing 0.5 on an active slider, and results or a zero-result message below after clicking Search."
      },
      {
        "title": "Test the same query in different modes and weights",
        "body": "A practical way to tune recall for your workspace is to run one test phrase in each mode and compare which notes or documents rise to the top. Exact identifiers — error codes like ERR_CERT_REVOKED, environment variable names or branch prefixes — usually shine in Keyword FTS5. Rough paraphrases — like typing canary rollout when your note says gate releases at ten percent traffic — benefit from the vector side. In Hybrid mode, nudging Vector weight down toward 0.3 favors exact wording while sliding it up to 0.7 favors word overlap fingerprints; at 0.0 Hybrid behaves like keyword-only and at 1.0 like vector-only. The terminal card shows the matching API calls (placeholders $API and $FMC_TOKEN — the UI itself does not pass a limit so it returns the API default of up to 8 results; the API accepts limit from 1 to 50). You do not need to manually index new notes first: each search automatically embeds missing or updated items among your visible candidates, so the vectors indexed count in the status bar can rise right after you search.",
        "image": "/guides/hybrid-retrieval-ranked-search/step-3.webp",
        "imageAlt": "Terminal card with curl examples comparing fts, vector and hybrid retrieval modes",
        "caption": "Run identical queries in Keyword FTS5, Vector only and Hybrid to see how rankings shift.",
        "callouts": [],
        "expectedResult": "You should see Found <N> results in <mode> mode in the status strip after each search, with result order changing as you switch Mode or Vector weight."
      },
      {
        "title": "Try suggestion chips and understand access filtering",
        "body": "Before your first query you will see the Ready to search your accessible context card shown in the screenshot. Just above it, next to Try:, three clickable suggestion chips — canary rollout, deployment checklist and incident response — fill the Query box and launch a search immediately when clicked. Every search is access-checked before any scores are computed: Mission Control filters candidate memories and knowledge documents in the database to items your account can access, so private projects never leak through search scores or excerpts. Human users can see global items plus items in accessible projects. Agent identities searching programmatically see only non-archived memories and documents in projects they belong to — global memories and global knowledge documents are excluded for agents here. If you explicitly pick a project you do not have permission to search, you will see You do not have permission to search this project. instead of results.",
        "image": "/guides/hybrid-retrieval-ranked-search/step-4.webp",
        "imageAlt": "Ready to search your accessible context prompt card explaining automatic access filtering",
        "caption": "Suggestion chips run instant test searches, and access filtering always happens before scoring.",
        "callouts": [],
        "expectedResult": "You should see your chosen suggestion phrase appear in Query and either result cards below or a clear no-matches message with your access scope respected."
      },
      {
        "title": "Read result cards, Score / FTS / Vec badges and links",
        "body": "Each result arrives as a card with badges at the top: Memory or Knowledge (source type), a project badge (Workspace for global items) and the kind — preference, decision, fact or context for memories, or doc for knowledge. Next comes the title (for memories, the first 80 characters of the note) and a short excerpt around the matched words (up to about 240 characters with ellipses). Below are three score pills rounded to three decimals: Score is the final blended rank score, FTS is the keyword-only score and Vec is the vector cosine similarity — comparing FTS and Vec shows which signal pulled that card up. A sky bar underneath gives a visual proportion of Score. Above the grid, a summary line shows the Score range, average and mode label (Hybrid, Keyword FTS5 or Vector). Ties break by FTS score when Vector weight is 0.5 or less (vector score above 0.5), then by most recently updated. Click Open in Knowledge → or Open in Memory → at the bottom of a card to jump to that section and inspect or edit the full item.",
        "image": "/guides/hybrid-retrieval-ranked-search/step-5.webp",
        "imageAlt": "Example JSON response showing knowledge and memory results with score, fts_score and vector_score",
        "caption": "Compare the FTS and Vec badges on a card to see why that item ranked where it did.",
        "callouts": [],
        "expectedResult": "You should see result cards in two- or three-column grids with Score, FTS and Vec numbers to three decimals and a working Open in Knowledge or Open in Memory link."
      },
      {
        "title": "Use Rebuild index and fix empty or noisy results",
        "body": "Click Rebuild index (beside Search) after bulk imports or whenever you suspect stale embeddings. It calls POST /api/mc/memory/vector/reindex with source \"all\" to recompute vectors for every live (non-archived) memory and knowledge document across the workspace and clean up stale vector rows left by deleted or archived items, then shows a notice like Reindexed 120 items (4 updated, 114 unchanged, 2 removed). Rebuilding is restricted to human operators — non-human callers receive an error that reindexing is only available to human operators. If you get No matching memories or knowledge documents found., work through the checklist in the terminal card: reset Project to All accessible projects and Source to All sources first (over-narrow filters are a common cause), shorten the query to its most distinctive words, switch Mode between Keyword FTS5 and Vector only to see which signal finds the item, keep Vector weight near 0.5, and confirm the memory is not archived. Clicking Search with an empty Query box simply shows Enter a search query to run hybrid retrieval.",
        "image": "/guides/hybrid-retrieval-ranked-search/step-6.webp",
        "imageAlt": "Terminal card showing Rebuild index POST request, example summary notice and troubleshooting checklist",
        "caption": "Rebuild index refreshes all live vectors; reset filters and query breadth before assuming data is missing.",
        "callouts": [],
        "expectedResult": "You should see a blue confirmation notice starting with Reindexed after clicking Rebuild index, and the vector count in the status strip updated to match."
      }
    ],
    "faq": [
      {
        "q": "Do I need to connect an external embedding model or API key?",
        "a": "No. Hybrid retrieval uses deterministic 256-d feature-hashing vectors (backend local-hash) computed directly on your Mission Control server. There are zero model downloads and zero network calls for embedding."
      },
      {
        "q": "Why is the Vector weight slider greyed out?",
        "a": "Vector weight only applies in Hybrid mode, which blends the two signals. Switch Mode back to Hybrid (default) to adjust it — it is intentionally disabled in Keyword FTS5 and Vector only modes."
      },
      {
        "q": "Why did a new memory show up in search before I clicked Rebuild index?",
        "a": "Searches automatically compute embeddings for missing or edited items among your visible candidates on the fly. Rebuild index is only needed for a full-workspace refresh and to clean stale rows from deleted or archived entries."
      },
      {
        "q": "Can agents search global memories and global knowledge documents here?",
        "a": "Not in hybrid retrieval. For agent callers, candidate filtering restricts search to non-archived memories and knowledge documents inside projects the agent belongs to. Global memories and global docs only participate for human users."
      }
    ],
    "relatedSlugs": [
      "memory-workspace-notes",
      "knowledge-docs-and-search",
      "mcp-server-access-and-tokens",
      "global-search-power-tips",
      "agent-detail-and-token-safety"
    ]
  },
  {
    "slug": "skills-create-and-govern",
    "category": "Agents & fleet",
    "title": "Create reusable skills and run security scans",
    "audience": "beginner",
    "summary": "Create governed skill packages on the Skills page, write clean SKILL.md instructions, understand heuristic security scan results, and review, publish and assign versions safely.",
    "keywords": [
      "skills",
      "skill package",
      "SKILL.md",
      "security scan",
      "heuristic scanner",
      "governance",
      "approve skill",
      "publish skill",
      "assign skill to agent",
      "skill version",
      "prompt injection check",
      "governed capabilities"
    ],
    "readingMinutes": 6,
    "prerequisites": [
      "A running self-hosted Mission Control instance and an admin account (only admins can create, review, publish or assign skills).",
      "Existing SKILL.md text you want to reuse, or a short capability idea you want agents to follow."
    ],
    "routesCovered": [
      "/skills"
    ],
    "steps": [
      {
        "title": "Open Skills and understand the governance gate",
        "body": "Open /skills from the left sidebar under GOVERNANCE. The header explains the rule of this page: governed capability packages where rejected content cannot ship, and warned content needs an explicit privileged decision. A skill package groups a reusable instruction document (SKILL.md), its description and one or more numbered versions. Every version is scanned automatically when you create it. On the right of the header you will find Refresh, which reloads the package list, and New skill package. If you sign in as a non-admin member, this page is a read-only view: an info banner notes that only admins can review, approve, publish or assign skill versions.",
        "image": "/guides/skills-create-and-govern/step-1.webp",
        "imageAlt": "Skills page header with Refresh and New skill package buttons marked 1 and 2",
        "caption": "The Skills registry lives at /skills; New skill package is the starting point for admins.",
        "callouts": [
          "1: Refresh — reload the package list after changes made elsewhere.",
          "2: New skill package — open the dialog to add a new governed skill."
        ],
        "expectedResult": "You should see the Skills heading, the governance description and either a package list or the No skill packages yet empty state."
      },
      {
        "title": "Add or import a skill package",
        "body": "Click New skill package either in the page header or in the center of the empty state shown here. Mission Control has no separate file-upload button on this dialog: to add an external skill, open its SKILL.md file, copy the text and paste it into the SKILL.md content box. Fill in Package name using kebab-case (2 to 64 lowercase letters, digits and hyphens, such as deploy-check). Enter an Initial version such as 1.0.0, add an optional Description and click Create package. If the name format is off, the form stops you with a kebab-case hint before anything is saved. Once created, a success banner reports the package name, version, scanner review state and number of findings.",
        "image": "/guides/skills-create-and-govern/step-2.webp",
        "imageAlt": "Skills empty state with a centered New skill package button highlighted",
        "caption": "Both New skill package buttons open the same creation dialog.",
        "callouts": [
          "1: Click New skill package to enter the package name, version and SKILL.md content."
        ],
        "expectedResult": "You should see a modal titled New skill package with Package name, Initial version, Description and SKILL.md content fields, plus a Create package button."
      },
      {
        "title": "Write SKILL.md content that scans cleanly",
        "body": "The SKILL.md content box holds Markdown instructions for the agent, with a maximum length of 50,000 characters. Start with a clear H1 heading, explain what the skill does in plain language, then write numbered steps and explicit safety boundaries. The example here passes the built-in scanner because it sticks to read-only checks, avoids shell pipelines, never asks the agent to read environment secrets and never tries to override system instructions. Once a version exists, its body is immutable: the UI labels it SKILL.md content (immutable once versioned). To change instructions later, open the package and click New version to create a separate version such as 1.1.0 instead of editing history.",
        "image": "/guides/skills-create-and-govern/step-3.webp",
        "imageAlt": "Dark text card showing a clean SKILL.md Markdown example with numbered steps and safety rules",
        "caption": "A clean SKILL.md draft: clear scope, read-only steps and no secret-reading or shell tricks.",
        "callouts": [],
        "expectedResult": "You should be able to paste Markdown like this into SKILL.md content and submit it without a format error."
      },
      {
        "title": "Understand the security scanner rules and evidence",
        "body": "Every save runs a deterministic line-by-line heuristic scanner — no external service is called. Findings fall into three severities. Reject findings come from rules such as pipe_to_shell (piping a download into a shell), destructive_root_delete, private_key_access, base64_exec_pipe or prompt_injection_override; any single reject finding sets the state to Rejected. Warn findings include webhook_post_exfil, shell_exec_api, file_delete_command, env_secret_read, embedded_secret and mild_instruction_override; warn findings without any reject set the state to Warned. Plain links only produce an info finding (external_url_reference), which still leaves the state Clean. Below the version actions, the Review evidence panel lists each rule ID, severity, line number and snippet. Embedded secrets are replaced with [redacted secret-like value], and URLs are trimmed to their host name.",
        "image": "/guides/skills-create-and-govern/step-4.webp",
        "imageAlt": "Reference card listing reject, warn and info heuristic skill scanner rules",
        "caption": "Reject rules block shipping outright; warn rules pause for a privileged admin decision.",
        "callouts": [],
        "expectedResult": "You should see review badges labeled Clean, Warned or Rejected, and findings with severity badges and rule IDs under Review evidence."
      },
      {
        "title": "Run review, handle warnings and publish",
        "body": "Select a package on the left (or search with Filter skills by name) and pick its Version from the dropdown. Use the action buttons to walk the gate in order. Run review re-runs the scanner and updates the badge from Unreviewed. Approve opens an optional Decision note dialog — Approve stays disabled until review has run — and Publish ships an approved version. For Warned content, clicking Approve becomes a privileged override flow (titled Approve warned content with privileged override?) with an Approve with override button and a warning that warnings remain visible; Publish is still a separate step. Rejected content cannot ship — publish a fixed new version instead. Reject opens a dialog asking for a Rejection reason, and Unpublish stops agents receiving that version later. The curl calls here mirror the same API actions.",
        "image": "/guides/skills-create-and-govern/step-5.webp",
        "imageAlt": "Terminal card with curl commands to review, approve and publish a skill version",
        "caption": "The same review, decision and publish steps are available through the REST API.",
        "callouts": [],
        "expectedResult": "You should see a Clean or approved badge with a Published tag and a notice such as Published name version."
      },
      {
        "title": "Assign a published skill to agents and iterate",
        "body": "Scroll to the Assign to agent card on the Skills package view. Its dropdown lists agents registered on the Agents page (shown here — for example Scribe Docs, Sentinel Reviewer and Forge Builder). Until the selected version is Published, the Assign button is disabled and an amber hint reminds you to Publish first to assign. Once published, pick an agent and click Assign; the list below shows who holds that exact version and gives each row an Unassign button. Skills are assigned per version, so an updated release does not silently change what an agent uses. To ship an improvement, click New version, review the suggested version number (such as 1.0.1) and new SKILL.md content, click Create version, then run review and publish on that new version. Unpublish an older version only when you are ready for its assigned agents to stop receiving it.",
        "image": "/guides/skills-create-and-govern/step-6.webp",
        "imageAlt": "Agents registry page listing registered agents that appear in the skill assignment dropdown",
        "caption": "Agent names in the skill assignment dropdown come from your Agents registry.",
        "callouts": [
          "1: Registered agents from /agents are the targets offered in Assign to agent."
        ],
        "expectedResult": "You should see a success notice saying Skill version assigned and the agent listed under that version's assignment list."
      }
    ],
    "faq": [
      {
        "q": "Can I import a skill folder or zip file directly?",
        "a": "The Skills page creates packages from pasted text rather than uploading zip archives. Copy the SKILL.md Markdown into SKILL.md content when you click New skill package, then add further revisions with New version."
      },
      {
        "q": "Why is the Publish button blocked on my skill?",
        "a": "Check the review state badge. Rejected versions can never ship — fix the flagged lines and add a new version with New version. Warned versions need an admin Approve with override first, and Unreviewed versions must pass Run review before Approve is enabled."
      },
      {
        "q": "Does a Clean scan guarantee the skill is safe?",
        "a": "No. The Review evidence panel explicitly notes that findings are deterministic heuristic review evidence, not a safety guarantee. Always read SKILL.md yourself before approving or publishing."
      },
      {
        "q": "What happens if I click Unpublish or Reject?",
        "a": "Unpublish removes the published status so assigned agents stop receiving that version until you publish again. Reject blocks shipping for that version permanently; only a new reviewed version can ship."
      }
    ],
    "relatedSlugs": [
      "governance-rules-and-policies",
      "refusals-why-agents-say-no",
      "security-prompt-guard",
      "register-and-manage-agents",
      "audit-log-forensics"
    ]
  },
  {
    "slug": "blueprints-ready-made-setups",
    "category": "Getting started",
    "title": "Start faster with Agent Blueprints and the demo fleet",
    "audience": "beginner",
    "summary": "Learn what Agent Blueprints include, seed or remove the zero-spend demo fleet, deploy a role-ready agent into a new or existing project, and customize it afterwards.",
    "keywords": [
      "blueprints",
      "agent blueprints",
      "demo fleet",
      "load demo fleet",
      "deploy blueprint",
      "starter tasks",
      "playbook",
      "templates",
      "quick start agents",
      "role templates",
      "starter schedule",
      "demo projects"
    ],
    "readingMinutes": 5,
    "prerequisites": [
      "A running self-hosted Mission Control instance and a signed-in human user account (blueprint deploys and demo seeding are human-only).",
      "Optional: an existing project or model connection if you plan to run real agent tasks after deploying."
    ],
    "routesCovered": [
      "/blueprints",
      "/board",
      "/projects"
    ],
    "steps": [
      {
        "title": "Open Agent Blueprints and see what a template bundles",
        "body": "Open /blueprints from the sidebar to reach Agent Blueprints & Demo Fleet. A blueprint is a pre-built job description for an agent: it bundles a name, tagline and longer description, a role (the six built-in blueprints all create worker agents), a default model provider and model ID, a set of permission scopes (such as tasks:read, tasks:write, messages:read, messages:write and approvals:request), full operating instructions and three sample tasks. Each template also carries a starter schedule defined as a cron expression in UTC. Above the gallery sits the Demo fleet card, which lets you try the workspace with pre-made sample data instead of deploying one role at a time.",
        "image": "/guides/blueprints-ready-made-setups/step-1.webp",
        "imageAlt": "Agent Blueprints page header and Demo fleet card describing the two demo projects and four agents",
        "caption": "The /blueprints page combines a reversible demo workspace and a six-role template gallery.",
        "callouts": [
          "1: Demo fleet card — seeds a complete sample workspace for exploration."
        ],
        "expectedResult": "You should see the Agent Blueprints & Demo Fleet heading and the Demo fleet card with its two projects and zero-spend description."
      },
      {
        "title": "Load or remove the demo fleet safely",
        "body": "Click Load demo fleet (marked 1) to seed the reversible demo workspace shown under the status pill (initially Not loaded). It creates 2 demo projects (Northstar product launch and platform reliability), 4 sample agents, 14 tasks spread across every Kanban stage, plus knowledge docs and memories. Schedules are disabled by default so there is zero model spend, and demo agents report offline until connected to a runtime because seeded tasks and deliverables are pre-written locally. Once seeded, Remove demo fleet becomes enabled and removes only those demo projects and their rows in one click — it never touches projects you create yourself. Two shortcut links, Open task board and Open reviews, also appear so you can jump straight to the seeded work. Use the filter box on the right (marked 2) to search templates by role, scope or tagline.",
        "image": "/guides/blueprints-ready-made-setups/step-2.webp",
        "imageAlt": "Demo fleet controls with Load demo fleet, Remove demo fleet and the Blueprint gallery filter box",
        "caption": "Load demo fleet seeds sample work; Remove demo fleet cleanly rolls it back.",
        "callouts": [
          "1: Load demo fleet — creates the 2 sample projects, 4 agents and 14 tasks.",
          "2: Filter blueprints box — narrows the gallery below as you type."
        ],
        "expectedResult": "You should see the demo status pill change from Not loaded to a loaded state and the Remove demo fleet button turn enabled."
      },
      {
        "title": "Browse the six blueprint cards",
        "body": "Below Blueprint gallery you get six curated roles: Release Manager, Security Auditor and Research Analyst (their card titles sit just above this crop, which shows their taglines, blue worker badges, descriptions and the bottom model ID pill edge), followed by QA Reviewer, DevOps On-Call and Knowledge Curator further down the grid. Further down each card — below the edge of this crop — you will also find its token scope chips, a Starter tasks list with three example task titles and a full-width Deploy button. If your search box hides everything, an empty state titled No blueprints match your filter reminds you to clear the search to see all six. Notice the gallery subtitle: starter schedules are opt-in, so deploying a card will not start recurring model calls unless you tick the schedule box in the next step.",
        "image": "/guides/blueprints-ready-made-setups/step-3.webp",
        "imageAlt": "Three blueprint gallery cards showing worker badges, descriptions and role summaries",
        "caption": "Card taglines, worker badges and model IDs in the gallery; scope chips, tasks and Deploy sit lower on each card.",
        "callouts": [],
        "expectedResult": "You should see the gallery cards with role badges, model ID pills, Starter tasks lists and a Deploy button on each card."
      },
      {
        "title": "Deploy a blueprint with your chosen options",
        "body": "Click Deploy on a blueprint card to open a modal titled Deploy followed by the blueprint name. Target project defaults to Create a new project, or pick an existing project from the dropdown. When creating a new one, set New project name (it starts as Blueprint Fleet and must not be blank). Agent name override is optional and defaults to the blueprint name; duplicate names automatically get a numeric suffix such as -2. Leave Create 3 starter tasks assigned to this agent checked to queue three playbook-backed tasks immediately, and only tick Enable the starter schedule if you want its cron job (shown in UTC) to run and consume model tokens. Click Deploy blueprint to submit. The API equivalent below requires exactly one of new_project_name or project_id — sending both or neither fails validation.",
        "image": "/guides/blueprints-ready-made-setups/step-4.webp",
        "imageAlt": "Terminal card showing a curl command that deploys a blueprint with starter tasks and playbook memory",
        "caption": "The modal and API create the same ordinary project, agent, task and memory records.",
        "callouts": [],
        "expectedResult": "You should see a modal titled for your chosen blueprint with Target project, Agent name override, the two checkboxes and a Deploy blueprint submit button."
      },
      {
        "title": "Review what was created on the task board",
        "body": "After a successful deploy, the modal shows a green confirmation such as Deployed Release Manager with 3 starter tasks, plus the agent's current status (offline until a runtime connects), the Tasks created count, Starter schedule enabled for this agent if you opted in, and Playbook memory saved to project memory. Click Open task board to jump to the task board shown here, where the starter tasks appear as queued cards (the board crop here is from a separate sample workspace, so expect your own project and agent names) with priority badges and your new agent as assignee, or click Open agents to inspect the agent record. Click Done to close the modal. Newly created blueprint projects also have auto-dispatch turned on, so once a runtime is connected and authorized, queued tasks can be picked up for execution.",
        "image": "/guides/blueprints-ready-made-setups/step-5.webp",
        "imageAlt": "Kanban task board cards showing task titles, priorities, projects and assigned agents",
        "caption": "Open task board in the deploy result takes you to queued starter tasks like these.",
        "callouts": [],
        "expectedResult": "You should see a task board where tasks assigned to your deployed agent appear with queued or active Kanban status."
      },
      {
        "title": "Customize the agent, project and playbook afterwards",
        "body": "A blueprint deployment is just a starting point — everything it creates is an ordinary Mission Control record you can edit later. Open Projects (shown here at /projects) to find the new project (its description names the blueprint it came from) or the existing project you targeted, then open its workspace. Edit the agent on /agents or its detail page to change the model provider and model ID, adjust scopes or update its instructions; you can also override models per project or per role under the project's Models settings. In project memory, find and edit the pinned preference memory titled after the operating playbook so future tasks follow your house rules. Review or disable starter cron jobs on the Schedules page if you enabled one. Remember that Remove demo fleet only cleans up the demo-seed projects — blueprint deployments are removed individually like any normal agent or project.",
        "image": "/guides/blueprints-ready-made-setups/step-6.webp",
        "imageAlt": "Projects list page showing active projects such as Security Hardening and Website Launch 2027",
        "caption": "Projects created by blueprints appear in the regular Projects list alongside your own work.",
        "callouts": [],
        "expectedResult": "You should see your new project listed under Projects with its name and blueprint description, ready to open and configure."
      }
    ],
    "faq": [
      {
        "q": "Will deploying a blueprint immediately spend model tokens?",
        "a": "Not by itself from schedules: Enable the starter schedule is unchecked by default, so no recurring job is created unless you opt in. Starter tasks are queued immediately, and if auto-dispatch plus a connected runtime are active on the target project they can start running model calls."
      },
      {
        "q": "What is the difference between Load demo fleet and Deploy?",
        "a": "Load demo fleet seeds a fixed sample workspace (2 projects, 4 agents, 14 pre-written tasks, docs and memories) that Remove demo fleet can wipe in one click. Deploy instantiates one chosen role blueprint as a real agent into a project you choose and is not removed by Remove demo fleet."
      },
      {
        "q": "Why is my newly deployed agent marked offline?",
        "a": "Deploy creates a Mission Control agent record with its role, model binding, scopes and playbook, but the agent stays offline until a real agent runtime connects and authenticates. Connecting a runtime is a separate step."
      },
      {
        "q": "Can I deploy the same blueprint more than once?",
        "a": "Yes. Give each deployment a different New project name (or pick separate existing projects), and use Agent name override if you want a custom label. If names collide, Mission Control appends a numeric suffix such as -2."
      }
    ],
    "relatedSlugs": [
      "guided-launch-wizard-and-onboarding",
      "configure-projects-and-repos",
      "register-and-manage-agents",
      "kanban-board-drag-and-statuses",
      "schedules-cron-and-intervals"
    ]
  },
  {
    "slug": "models-settings-defaults",
    "category": "Connections & models",
    "title": "Set default models in Mission Control Settings",
    "audience": "beginner",
    "summary": "Configure instance name, default model provider and model ID on the Settings page, understand model precedence, and connect defaults to project model policies.",
    "keywords": [
      "default model",
      "settings",
      "model provider",
      "instance profile",
      "default_model_provider",
      "default_model_id",
      "model precedence",
      "model defaults",
      "save settings",
      "timezone",
      "local models default",
      "feature flags"
    ],
    "readingMinutes": 5,
    "prerequisites": [
      "A running self-hosted Mission Control instance and an admin account (saving instance profile and model defaults on the API requires admin).",
      "The model provider name and model ID you want to use as the instance-wide fallback."
    ],
    "routesCovered": [
      "/settings",
      "/projects/[id]/models"
    ],
    "steps": [
      {
        "title": "Open Settings and review the instance profile",
        "body": "Open /settings from the sidebar (Configuration, then Settings). The subtitle notes that everything on this page is stored on this installation. At the top right, admins see Export workspace — a button that downloads a JSON backup file of your workspace while excluding credentials and connector secrets — next to Reload, which re-fetches current settings from the server. The main card on the left is Instance profile: its subtitle explains that it is shown across the panel and used as the default model binding for new agents. Its first field, Instance name (marked with an asterisk), is required; leaving it blank stops saving with an error. On the right, Local account shows your signed-in profile and role, with a Sign out button that clears this browser's session token.",
        "image": "/guides/models-settings-defaults/step-1.webp",
        "imageAlt": "Settings page header with Export workspace, Reload and Instance profile card marked 1",
        "caption": "The Settings page at /settings keeps instance defaults, profile and account controls in one place.",
        "callouts": [
          "1: Instance profile — the card holding your instance-wide model defaults."
        ],
        "expectedResult": "You should see the Settings heading, Instance profile and Local account cards, and your current saved values in the form."
      },
      {
        "title": "Enter default model provider, model ID and timezone",
        "body": "In Instance profile, fill in Default model provider (optional) — the field hint suggests examples such as flightplan, local_models or ollama, and this capture shows local_models. Next to it, enter Default model ID (optional): the hint explains it is used when an agent does not specify its own model, so type the exact model name your provider expects (for example llama3.1:8b for a local model server, or a provider-specific model ID). Below those is Timezone, which expects an IANA name such as UTC or Europe/Amsterdam for display. Click Save settings at the bottom of the form (its top edge peeks in at the bottom of this crop). A green Settings saved. banner confirms success. Click Reset to undo unsaved edits, and leave the optional fields blank (saved as null) if you want no instance-wide model fallback.",
        "image": "/guides/models-settings-defaults/step-2.webp",
        "imageAlt": "Instance profile form showing Default model provider, Default model ID and Timezone inputs",
        "caption": "Default model provider and Default model ID form the instance-level fallback pair.",
        "callouts": [],
        "expectedResult": "You should see a green Settings saved. confirmation banner and your provider and model values retained in the inputs."
      },
      {
        "title": "Know when your default model wins — and when it is overridden",
        "body": "Instance defaults are a fallback, not a forced override. Mission Control's model resolver checks several layers in priority order. A role override (per-role provider or model in a project's model policy) wins first; next comes the project default model policy, then the model explicitly bound on the agent itself, and only when none of those set a provider or model does it fall back to instance_default — the Default model provider and Default model ID you set here. If nothing is configured at any layer, the source is reported as No default configured. Partial role overrides are friendly: a blank model field inherits the project default model, then the agent's model, then the instance default. On a project's Models page, the Effective model preview panel labels the winning source for each role (Role override, Project default, Agent model or Instance default) so you never have to guess.",
        "image": "/guides/models-settings-defaults/step-3.webp",
        "imageAlt": "Reference card listing the five model resolution sources from highest to lowest priority",
        "caption": "Instance defaults are layer 4 of 5 — useful as a fallback, overridden by project, role or agent settings.",
        "callouts": [],
        "expectedResult": "You should be able to predict whether a new agent inherits your /settings model or picks up a project or agent-specific model."
      },
      {
        "title": "Connect instance defaults to project model policies",
        "body": "Most teams layer project defaults on top of the instance fallback. Open a project's model page (/projects/[id]/models — shown here for Website Launch 2027) to find Project default model, which is used for any role without its own model or provider override and fills partial role overrides. Set its provider, model or Credential profile, then click Save policy (marked 1) or Reset to defaults. Further down that page, Role overrides let you give coordinator, worker and reviewer (or custom roles added with Add role) different providers or models with Save overrides, while blank fields inherit the project default. The Credential profile dropdown pulls named BYOK keys saved on /settings/providers so you never paste API keys into project policies. The Edit providers link at the top right takes you to that provider-keys page.",
        "image": "/guides/models-settings-defaults/step-4.webp",
        "imageAlt": "Project Models page with Save policy, Reset to defaults and Project default model card",
        "caption": "Project model policies sit above instance defaults in precedence and reference BYOK profiles by name.",
        "callouts": [
          "1: Save policy — saves project default provider, model and credential profile.",
          "2: Project default model — the card that overrides instance defaults for this project."
        ],
        "expectedResult": "You should see a saved model policy where blank role fields inherit the project default and effective preview reflects the project source."
      },
      {
        "title": "Update or back up defaults with the API (optional)",
        "body": "The Settings form talks to GET /api/mc/settings and PATCH /api/mc/settings (via api.settings.get and api.settings.update). You can read or update the same fields from a terminal, as shown here — note that PATCH requires an admin token and records an audit log entry with action settings.updated. Set FMC_API to the URL shown in the API CONNECTION card on the right of your Settings page (that card also notes requests use an Authorization bearer token and the endpoint can be overridden at build time with NEXT_PUBLIC_API_URL). Keep null or omit default_model_provider and default_model_id to leave them unset. After changing settings via API, click Reload on the Settings page to refresh your open browser tab. Saving a default model here only stores configuration — make sure the matching provider credentials or local model server are actually configured and reachable.",
        "image": "/guides/models-settings-defaults/step-5.webp",
        "imageAlt": "Terminal card with curl GET and PATCH commands for /api/mc/settings using placeholder token",
        "caption": "API calls mirror the Settings form and record a settings.updated audit entry.",
        "callouts": [],
        "expectedResult": "You should get a JSON response echoing your updated default_model_provider and default_model_id values, and Reload shows them in the UI."
      },
      {
        "title": "Check Feature flags and Related configuration links",
        "body": "Scrolling further down /settings brings you to two lower cards, plus member management for admins. Feature flags lists optional boolean toggles exposed by this installation, with a Save feature flags button shown whenever toggleable flags exist — on the instance captured here no feature flags are exposed (this crop shows the card header and empty-state icon, with the No feature flags exposed message just below the bottom crop edge), which is completely normal and unrelated to your model defaults. The Related configuration card is your map for everything that is not stored in Instance profile: Integrations (/settings/integrations for FlightPlan routing, local models, artifact storage and hosting), MCP access (/settings/mcp, visible starting at the bottom edge of this crop), ChatGPT Secure MCP Tunnel (/settings/coordinator-integrations) and Documentation (/docs). Below them, Members & access lets an admin create separate accounts with member or admin roles and temporary passwords — useful because editing default models is an admin-level action.",
        "image": "/guides/models-settings-defaults/step-6.webp",
        "imageAlt": "Settings lower cards showing Feature flags empty state and Related configuration links",
        "caption": "Model defaults live in Instance profile; Related configuration links out to provider, integration and MCP pages.",
        "callouts": [],
        "expectedResult": "You should see the Related configuration list with Integrations and MCP access links, and either feature flag toggles or the No feature flags exposed message."
      }
    ],
    "faq": [
      {
        "q": "I saved Default model ID on Settings, but my agent used another model. Why?",
        "a": "Instance defaults only apply when nothing more specific is set. A project model policy default, a per-role override, or a model bound directly on the agent record all take priority. Check Effective model preview on the project's Models page to see which source won."
      },
      {
        "q": "Why can't I click Save settings or why does saving fail with a permission error?",
        "a": "The backend PATCH /settings route requires an admin user. Members can view non-sensitive settings fields, and the UI still renders the form, so an admin token is needed to persist changes. Also make sure Instance name is not empty."
      },
      {
        "q": "Do I paste my API key into Default model provider?",
        "a": "No. Default model provider holds a provider name (the field hint suggests flightplan, local_models or ollama), never a secret. Store keys on the Provider keys page (/settings/providers) or in Integrations and reference them through model policies."
      },
      {
        "q": "Does Export workspace include my API keys?",
        "a": "No. When Export workspace finishes, Mission Control explicitly reports that credentials and connector secrets were excluded from the downloaded JSON file."
      }
    ],
    "relatedSlugs": [
      "settings-hub-and-preferences",
      "provider-profiles-byok",
      "integrations-hub-models-storage-hosting",
      "projects-model-policy",
      "connect-flightplan-assistant-token"
    ]
  },
  {
    "slug": "provider-profiles-byok",
    "category": "Connections & models",
    "title": "Add a model provider profile with BYOK tokens",
    "audience": "beginner",
    "summary": "Save named BYOK provider API keys on the Provider keys page with write-only storage, understand last-four masking, rotate or delete keys, and use them in project model policies.",
    "keywords": [
      "byok",
      "provider keys",
      "provider profiles",
      "API key",
      "bring your own key",
      "OpenAI-compatible",
      "local models",
      "custom endpoint",
      "base URL",
      "write-only secret",
      "rotate API key",
      "credential profile"
    ],
    "readingMinutes": 6,
    "prerequisites": [
      "An admin account on your Mission Control installation (only administrators can add, edit, rotate or delete provider keys).",
      "An API key from your model provider, or a running local OpenAI-compatible model server for which no key is required."
    ],
    "routesCovered": [
      "/settings/providers",
      "/projects/[id]/models",
      "/settings/integrations"
    ],
    "steps": [
      {
        "title": "Open Provider keys and read the storage guarantee",
        "body": "Open /settings/providers from the Settings pages. The page is titled Provider keys — named BYOK (bring your own key) credentials that your workspace and project model policies can reference. The blue shield banner states the security model plainly: keys are stored locally in your Mission Control database (server-side on your installation) and are never returned by list APIs, with only the last 4 characters shown after saving. That means saving a key is write-only: once saved, neither you nor an admin can read the full secret back through this page — you rotate it by entering a replacement. If you sign in as a member rather than an admin, a warning banner explains that members can only view saved profile labels and key hints. Use Refresh in the top right to reload the list. Below the banner is the Add provider credential profile card.",
        "image": "/guides/provider-profiles-byok/step-1.webp",
        "imageAlt": "Provider keys page with write-only storage banner and Add provider credential profile card",
        "caption": "Provider keys are stored server-side in your Mission Control database and masked after saving.",
        "callouts": [
          "1: Storage guarantee banner — explains why only the last 4 characters are ever shown.",
          "2: Add provider credential profile — the form card where new BYOK profiles are created."
        ],
        "expectedResult": "You should see the Provider keys heading, the blue key-storage info banner and the Add provider credential profile card (admins only)."
      },
      {
        "title": "Choose a provider and fill in key, label, model and Base URL",
        "body": "In Add provider credential profile, start with Provider: the dropdown offers OpenAI, Anthropic, Kimi / Moonshot, OpenRouter, Local models and Custom OpenAI-compatible. Pick Custom OpenAI-compatible for an OpenAI-compatible proxy or gateway, or Local models for Ollama or another local server. Switching Provider auto-fills Base URL with its default: https://api.openai.com/v1 (OpenAI), https://api.anthropic.com (Anthropic), https://api.moonshot.ai/v1 (Kimi), https://openrouter.ai/api/v1 (OpenRouter), http://127.0.0.1:11434/v1 (Local models) or http://127.0.0.1:8000/v1 (Custom) — override Base URL for proxies or local endpoints. Give Label a memorable name such as Ollama workstation. Enter API key / secret in the masked password field: required for OpenAI, Anthropic, Kimi and OpenRouter, optional for Local models and Custom without authentication. Default model is an optional model ID (placeholder e.g. gpt-4o-mini) to use by default with this credential. FlightPlan routing keys are not in this dropdown — see step 6 for Integrations.",
        "image": "/guides/provider-profiles-byok/step-2.webp",
        "imageAlt": "Provider credential form fields for Provider, Label, API key secret, Default model and Base URL",
        "caption": "All six provider choices share one form; Base URL auto-fills when you switch Provider.",
        "callouts": [],
        "expectedResult": "You should see the Provider dropdown, Label, API key / secret password field, Default model and Base URL populated with the selected provider's default URL."
      },
      {
        "title": "Save the profile and confirm write-only storage",
        "body": "Click Save profile (marked 1, at the bottom right of the form). Before sending, the page checks your entries locally: Label cannot be blank, Base URL must start with http:// or https:// and contain no spaces or embedded user:pass@ credentials, and an API key is required for cloud providers (local and custom endpoints may leave it blank). On success, Mission Control immediately wipes the secret, label and model from the form on your screen and shows a green notice: Provider profile saved. The secret is stored write-only and cannot be read back. Your saved profile then appears in the matching provider's card below — here the OpenAI summary card is empty with a 0 profiles pill (marked 2), and after saving your label it switches to 1 profile and lists the Base URL, model and masked key hint in the form of four dots and the last 4 characters (or a No key stored badge for keyless local profiles), along with Edit and Delete buttons. If saving fails validation, an error banner appears above the form and the typed secret box is cleared for safety.",
        "image": "/guides/provider-profiles-byok/step-3.webp",
        "imageAlt": "Save profile button at top right and an empty OpenAI profiles summary card below it",
        "caption": "After Save profile succeeds, only a masked last-four hint appears under the provider section.",
        "callouts": [
          "1: Save profile — validates and stores the credential profile.",
          "2: Provider summary card — lists saved profiles and profile counts for this provider."
        ],
        "expectedResult": "You should see the green write-only success notice, an empty password input on the form, and your profile listed with a •••• last-four hint."
      },
      {
        "title": "Rotate, edit or delete a saved profile",
        "body": "Use the buttons on a saved profile's row to maintain it. Click Edit to open the modal titled Edit followed by your label; its subtitle reminds you that only fields you change are updated and to leave the secret blank to keep the existing key. You can change Label, Base URL or Default model, or type a new key into Replace key (which starts blank and never displays the old secret). Only Local models and Custom profiles also show a Clear stored key checkbox for removing a key entirely. Click Save changes to apply, or Cancel to discard — the modal wipes its secret box on close. Click Delete to open the Delete provider profile? confirmation and confirm with Delete profile: this removes the stored key from Mission Control and clears project model policies that referenced it (those policies then inherit defaults), but it does NOT revoke the key at your provider — revoke it in the provider's own dashboard too. The terminal card shows the matching REST endpoints.",
        "image": "/guides/provider-profiles-byok/step-4.webp",
        "imageAlt": "Terminal card with curl POST and PATCH examples for creating and rotating provider profiles",
        "caption": "Omit secret in a PATCH to keep the stored key; send a new value to rotate it.",
        "callouts": [],
        "expectedResult": "You should see the updated notice after Save changes, or your profile removed from its provider card after Delete profile."
      },
      {
        "title": "Reference your profile from project model policies",
        "body": "Saved profiles do not take effect until a model policy points at them. Open a project's Models page (/projects/[id]/models, shown here) and look for Credential profile in the Project default model card (the dropdown near the top right reading None (use provider default) in this capture). Choosing a saved profile there attaches its stored credential — and its Base URL, used whenever a role does not set its own Base URL — to the project default. Below it, the Role overrides section (heading marked 1) lets coordinator, worker and reviewer roles override the profile individually: each role's Credential profile dropdown defaults to Inherit project profile. In Mission Control's resolver, a role credential profile wins over the project credential profile, and a role Base URL wins over the profile Base URL. Click Save policy (higher on the page) or Save overrides for role changes. Remember that deleting a profile later returns policies that used it to inheriting defaults.",
        "image": "/guides/provider-profiles-byok/step-5.webp",
        "imageAlt": "Project Models page showing Credential profile dropdown and Role overrides section",
        "caption": "Credential profile dropdowns let projects and roles reference saved BYOK keys by label instead of raw secret.",
        "callouts": [
          "1: Role overrides — per-role settings where each role can inherit or pick a credential profile."
        ],
        "expectedResult": "You should see your saved profile labels available in the Credential profile dropdowns on the project's Models page."
      },
      {
        "title": "Handle FlightPlan routing keys and connection testing",
        "body": "Two things often surprise people here. First, to route inference through a FlightPlan account instead of an OpenAI-compatible BYOK profile, open /settings/integrations and find FlightPlan account & model routing (fields shown here): Inference API key is required for routing, while Account token (account-level operations) and Agent token (agents calling FlightPlan on your behalf) are optional, and Default model (example flightplan/router-default) applies when a project, agent or task does not name one. These secrets are write-only too — leave a saved field blank to keep it, or use Clear before saving to erase it. Second, this Provider keys page does not call the model provider on save — it validates format and stores the key. For live connectivity probes, go to /settings/integrations and use Test connection on the relevant card (such as Local models or FlightPlan). Click Save changes on that card first: Test connection is disabled while you have unsaved edits because probes run against saved server-side settings, and results appear as Connection test passed or Connection test failed.",
        "image": "/guides/provider-profiles-byok/step-6.webp",
        "imageAlt": "FlightPlan integration fields for Inference API key, Default model, Account token and Agent token",
        "caption": "FlightPlan routing keys live on /settings/integrations, where live Test connection probes are also available.",
        "callouts": [],
        "expectedResult": "You should understand which page owns each key type and where to run Test connection after clicking Save changes."
      }
    ],
    "faq": [
      {
        "q": "Can I copy my API key back out of Mission Control later?",
        "a": "No. Keys are write-only once saved. List APIs never return the secret and the UI only shows four dots plus the last 4 characters. Keep your original key in a password manager; if you lose it, enter a fresh key via Edit > Replace key or issue a new key at your provider."
      },
      {
        "q": "Why does Base URL reject my entry with user:pass@ in it?",
        "a": "For security, Base URL validation refuses embedded username or password credentials (anything with @), whitespace and non-http(s) schemes. Put the API key in the API key / secret field instead, and keep Base URL as a clean http:// or https:// endpoint."
      },
      {
        "q": "Do Local models or Custom OpenAI-compatible profiles need an API key?",
        "a": "Only if your local server or proxy requires one. The form marks API key / secret as optional for local_models and custom providers and explains that it is optional for local endpoints without authentication."
      },
      {
        "q": "If I delete a profile here, is the key cancelled with OpenAI or my provider?",
        "a": "No. Deleting removes the key from Mission Control and unlinks project policies that referenced it, but Mission Control's own confirmation dialog reminds you to revoke the key in your provider's dashboard separately."
      }
    ],
    "relatedSlugs": [
      "models-settings-defaults",
      "projects-model-policy",
      "integrations-hub-models-storage-hosting",
      "use-byok-token-assistant",
      "settings-hub-and-preferences"
    ]
  },
  {
    "slug": "integrations-hub-models-storage-hosting",
    "category": "Connections & models",
    "title": "Connect FlightPlan, local models, storage and hosting",
    "audience": "beginner",
    "summary": "Walk through the Integrations settings hub: FlightPlan model routing, local model servers, S3-compatible artifact storage, Docker or FlightPlan hosting, write-only secrets and connection tests.",
    "keywords": [
      "integrations",
      "settings integrations",
      "FlightPlan",
      "local models",
      "ollama",
      "openai-compatible",
      "S3 storage",
      "MinIO",
      "artifact storage",
      "hosting",
      "Docker hosting",
      "test connection",
      "write-only secrets",
      "agent hosting"
    ],
    "readingMinutes": 7,
    "prerequisites": [
      "A running self-hosted Mission Control installation (Settings pages are accessible to signed-in users; manage integration config from your admin session).",
      "Only for what you plan to connect: FlightPlan inference key, a reachable local model server, S3-compatible bucket details, or Docker running on the host."
    ],
    "routesCovered": [
      "/settings/integrations",
      "/settings"
    ],
    "steps": [
      {
        "title": "Open the Integrations hub and read its status overview",
        "body": "Open /settings/integrations directly or from Settings via the Related configuration link (the breadcrumb at the top reads Settings / Integrations). The subtitle makes the philosophy clear: everything here is optional and Mission Control runs fully locally without any external account, backed by the Local only: no external services required badge. At the top right, Setup guide (marked 1) opens the in-app documentation at /docs, and Refresh re-reads every integration status. On the left, the This page navigation lists the five sections in order — FlightPlan, Local models, Storage, Hosting and Agent hosting — each with a status dot and one of four statuses: Connected, Error, Not configured or Disabled. On the far right, the summary counter shows how many are enabled and connected (0 of 5 enabled · 0 connected in this capture). A footer note reminds you that settings apply immediately after saving.",
        "image": "/guides/integrations-hub-models-storage-hosting/step-1.webp",
        "imageAlt": "Integrations settings header with Setup guide, Refresh, legend pills and status summary counter",
        "caption": "The Integrations hub groups five optional services under a single enabled/connected summary.",
        "callouts": [
          "1: Setup guide — opens the built-in documentation at /docs."
        ],
        "expectedResult": "You should see the Integrations heading, Local only status pill, This page navigation links and the summary counter of enabled and connected services."
      },
      {
        "title": "Enable FlightPlan routing and handle write-only secrets",
        "body": "The first card is FlightPlan account & model routing, which optionally routes inference through your FlightPlan account — when disabled, Mission Control uses only your local configuration. Each card has an Enable this integration checkbox (switch marked 1 on the right); while off, disabled integrations are left untouched and never called. Base URL defaults to https://flightplan.ai, or point it at a self-hosted or staging FlightPlan-compatible gateway. On the left you see the remaining section shortcuts and the Secrets are write-only box: saved keys and tokens are never shown again, and leaving a secret field blank keeps the stored value. Once saved, a secret box shows a masked saved placeholder; click the Clear link to mark it for removal on save (or Undo to keep it). Click Save changes at the bottom of the card to commit edits, or Discard changes to revert unsaved fields. Config is stored on your installation in the Mission Control data directory with owner-only (0600) file permissions, and secret values never appear in API responses.",
        "image": "/guides/integrations-hub-models-storage-hosting/step-2.webp",
        "imageAlt": "FlightPlan integration card with Enable this integration toggle and Base URL input plus Secrets are write-only sidebar note",
        "caption": "Disabled integration cards are never called; secrets are write-only once saved.",
        "callouts": [
          "1: Enable this integration switch — turn on to allow this integration to be used after saving."
        ],
        "expectedResult": "You should see the enable switch reflect your choice, a dirty-state notice if you have unsaved edits, and Save changes enabled once fields differ."
      },
      {
        "title": "Finish FlightPlan credentials and run a connection test",
        "body": "Below Base URL, complete the FlightPlan fields shown here. Inference API key is required for model routing (placeholder starts fp_…) and is write-only. Account token and Agent token are OPTIONAL: account token is for account-level operations, agent token for when agents call FlightPlan on your behalf — leave either blank to keep the stored token. Default model (optional, placeholder flightplan/router-default) applies when a project, agent or task does not name one, unless a project policy overrides it. Click Save changes at the bottom of the card, then Test connection (just below this crop). The FlightPlan probe checks {base_url}/api/health (falling back to /v1/models on 404, 5-second timeout). A green Connection test passed or red Connection test failed alert appears. Common messages: FlightPlan base URL is not configured., FlightPlan API timed out after 5s., Could not reach FlightPlan API (...) or FlightPlan API returned HTTP 401/403 (key rejected) or 502/503 (gateway error).",
        "image": "/guides/integrations-hub-models-storage-hosting/step-3.webp",
        "imageAlt": "FlightPlan integration write-only key fields for Inference API key, Default model, Account token and Agent token",
        "caption": "Save the FlightPlan fields before running Test connection so the probe uses stored values.",
        "callouts": [],
        "expectedResult": "You should see Inference API key, Default model, Account token and Agent token fields, and after saving and testing a Connection test passed or failed alert with a message."
      },
      {
        "title": "Connect local models (Ollama or OpenAI-compatible)",
        "body": "The Local models card connects an OpenAI-compatible server or Ollama without any cloud account. Set Provider to OpenAI-compatible or Ollama (reported in checks) and enter Base URL — for Ollama include /v1 on the OpenAI-compatible path, such as http://127.0.0.1:11434/v1. The UI placeholder shows http://host.docker.internal:11434/v1 because from inside Docker you must use host.docker.internal, not 127.0.0.1, to reach a model server on your host machine. API key is optional for most local servers, and Default model (example llama3.1:8b) is passed when none is named. Click Save changes, then Test connection, which sends GET {base_url}/models (5-second timeout). Use exact failure messages to troubleshoot: timed out means slow/unreachable address; Could not reach local model endpoint means the server is down or loopback failed inside Docker; HTTP 401 means wrong or missing API key; HTTP 404 means wrong path. To make it your instance fallback, set Default model provider and Default model ID on /settings.",
        "image": "/guides/integrations-hub-models-storage-hosting/step-4.webp",
        "imageAlt": "Configuration card showing Local models example values, probe path and common error messages",
        "caption": "Save local model settings before testing; Docker containers must reach the host via host.docker.internal.",
        "callouts": [],
        "expectedResult": "You should see a green Connection test passed alert with Local model endpoint is reachable. (or a specific message telling you which part to fix)."
      },
      {
        "title": "Choose local or S3-compatible artifact storage",
        "body": "The Artifact storage (S3-compatible) card stores task artifacts and files. Driver defaults to Local filesystem, which writes blobs under FMC_DATA_DIR/files on this machine and needs no external service — endpoint and key fields are hidden for local. Pick MinIO, S3-compatible or FlightPlan S3 for remote storage to reveal Endpoint (placeholder http://localhost:9000), Region (optional, e.g. us-east-1), Bucket (e.g. mission-control), write-only Access key and Secret key (required for remote drivers), and optional Key prefix (like artifacts/). Click Save changes, then Test connection: local driver writes and deletes a probe file, while remote drivers put, list and delete a small test object — so access keys need read, write and delete rights on the bucket. Common errors: S3 endpoint is not configured., S3 configuration is incomplete; missing: ... or S3 storage test failed: ... (unreachable endpoint, missing bucket or bad credentials; a missing optional S3 client library also returns a clear error rather than crashing).",
        "image": "/guides/integrations-hub-models-storage-hosting/step-5.webp",
        "imageAlt": "Configuration card comparing local filesystem storage and remote MinIO or S3-compatible bucket settings",
        "caption": "Remote storage tests write and delete a tiny object, so keys need write and delete access.",
        "callouts": [],
        "expectedResult": "You should see the Driver dropdown fields adjust to your selection and a Storage status that becomes Connected after a successful test on an enabled card."
      },
      {
        "title": "Configure Hosting and Agent hosting, then save and test",
        "body": "The last two cards control hosted workloads and hosted agent runs. On Hosting, Driver chooses Local Docker (uses your machine's Docker daemon and runs a docker info check with a 4-second timeout on Test connection) or FlightPlan (forwards operations via FlightPlan base URL, default https://flightplan.ai, and write-only FlightPlan token). Default image is optional when deployments do not name one. The Agentic hosting card (nav label Agent hosting) runs agent instances on local Docker or FlightPlan with Driver, FlightPlan base URL and FlightPlan token, plus Maximum concurrent agents (default 4, range 1 to 100) to cap concurrent local instances. Common Docker failures: Docker is not available on this host. (not installed), Docker daemon is not reachable. (start Docker) and Docker daemon did not respond in time.; FlightPlan driver tests report a missing base URL or token. On every card, Save changes activates once dirty, Test connection unlocks once saved, and Discard changes resets to saved values.",
        "image": "/guides/integrations-hub-models-storage-hosting/step-6.webp",
        "imageAlt": "Configuration card summarizing Hosting and Agentic hosting drivers, concurrency limit and Docker probe messages",
        "caption": "Hosting checks the Docker daemon or FlightPlan token; unsaved changes must be saved before testing.",
        "callouts": [],
        "expectedResult": "You should see the Hosting and Agent hosting cards saved and tested with clear pass or Docker/token failure messages and updated header counters."
      }
    ],
    "faq": [
      {
        "q": "Why is Test connection greyed out on an integration card?",
        "a": "Test connection runs against the configuration saved on the server. Whenever you have edited a field or toggled enable without saving, the card shows Unsaved changes. Save first — connection tests use the saved configuration. Click Save changes to unlock Test connection, or Discard changes to revert."
      },
      {
        "q": "How do I remove a saved secret without typing a new one?",
        "a": "On a configured secret field click Clear (then Undo if you change your mind before saving) and click Save changes. The backend receives clear_secret for that field and erases the stored secret. Simply leaving the box blank keeps the existing secret."
      },
      {
        "q": "Do I need FlightPlan or an S3 bucket to use Mission Control?",
        "a": "No. Mission Control runs fully locally without any external account: the Local only badge reflects that default. The local storage driver writes under FMC_DATA_DIR/files and local models can point straight at Ollama or any OpenAI-compatible server."
      },
      {
        "q": "Are integration secrets returned by the API or shown in logs?",
        "a": "No. List and get endpoints return non-secret fields and per-secret configured flags only, and probe errors omit secret values. Config is stored in integrations.json inside the Mission Control data directory with owner-only (0600) permissions — protect that directory and its backups on your host."
      }
    ],
    "relatedSlugs": [
      "models-settings-defaults",
      "provider-profiles-byok",
      "settings-hub-and-preferences",
      "artifacts-deliverables-browser",
      "open-source-docs-center"
    ]
  },
  {
    "slug": "external-issues-import",
    "category": "Connections & models",
    "title": "Import external issues from connected trackers",
    "audience": "beginner",
    "summary": "Turn GitHub issues into queued Mission Control tasks from External issue import, with a server-side opt-in switch, dry-run previews, and duplicate-safe imports.",
    "keywords": [
      "github issues",
      "import issues",
      "external issues",
      "issue import",
      "preview issues",
      "dry run",
      "import as tasks",
      "FMC_ISSUES_SYNC_ENABLED",
      "GITHUB_TOKEN",
      "queued tasks",
      "integrations",
      "task import",
      "idempotent import",
      "GitHub token",
      "settings integrations issues"
    ],
    "readingMinutes": 6,
    "prerequisites": [
      "A signed-in Mission Control user account",
      "At least one project in Mission Control to receive the imported tasks",
      "An operator who can edit environment variables and restart the API server"
    ],
    "routesCovered": [
      "/settings/integrations/issues",
      "/board"
    ],
    "steps": [
      {
        "title": "Open External issue import and check the server status badge",
        "body": "In the left sidebar under System, click Issue import (or open /settings/integrations/issues directly). The page is titled External issue import and pulls GitHub issues into local Mission Control tasks — an optional connector that is off by default on the server. Look at the Connector status card and its top-right badge: it shows Checking… while loading, Enabled (accent) when GitHub requests are allowed, or Disabled by server policy (amber) when the server has opted out. While disabled, a warning box explains that both preview and import return HTTP 403 — even for admin users — and that admins cannot override it from the browser. Use Refresh status in the page header after any server change to re-read the policy from /api/mc/integrations/issues/status.",
        "image": "/guides/external-issues-import/step-1.webp",
        "imageAlt": "External issue import header with Refresh status button and Disabled by server policy badge",
        "caption": "The External issue import header and Connector status card show whether the server allows GitHub requests.",
        "callouts": [
          "1: Refresh status re-checks server policy and token configuration from the API.",
          "2: The badge shows Disabled by server policy (amber) or Enabled when allowed."
        ],
        "expectedResult": "You should see the External issue import heading, a Refresh status button, and either an amber Disabled by server policy badge or an Enabled badge in Connector status."
      },
      {
        "title": "Read the four status tiles and the token safety rule",
        "body": "Below the status banner, four tiles summarize how the connector is configured. Provider shows github, and Fixed provider host shows api.github.com — the only host the API will ever contact. Server token reads Configured in server env when an operator supplied a GitHub token on the API server, or Not set in server env (public repos only) when it relies on unauthenticated public-repository access. Default mode shows Dry run (preview only). Scroll slightly further to Operator setup (server environment only) and read the bold warning: Never paste tokens into this browser form. The form deliberately has no token field and no custom URL field; all secrets live in environment variables on the API server, never in browser storage or form inputs.",
        "image": "/guides/external-issues-import/step-2.webp",
        "imageAlt": "Provider, fixed host, server token, and default mode tiles above the token warning",
        "caption": "Status tiles report provider, fixed host, server token presence, and default mode — without exposing secrets.",
        "callouts": [
          "1: The Fixed provider host tile confirms api.github.com — requests never go elsewhere.",
          "2: Never paste tokens into this browser form; credentials stay on the server."
        ],
        "expectedResult": "You should see the four status tiles (Provider, Fixed provider host, Server token, Default mode) and the amber Never paste tokens warning."
      },
      {
        "title": "Have an operator enable the connector on the API server",
        "body": "If the status badge says Disabled by server policy, someone with access to the machine or container running the Mission Control API must turn it on. In the API server's environment, set FMC_ISSUES_SYNC_ENABLED=true. If you need private repositories or higher GitHub API rate limits, also set GITHUB_TOKEN (or GH_TOKEN, which the API also reads) to a GitHub credential on the server — never paste it into Mission Control. Restart the API server so the new environment variables take effect, then return to External issue import in your browser and click Refresh status. When enabled, the card shows an Enabled badge and a blue info message reminding you that every run defaults to a dry run and nothing is written to the database until you uncheck dry-run and confirm an import.",
        "image": "/guides/external-issues-import/step-3.webp",
        "imageAlt": "Terminal card showing server environment variables for enabling issue sync",
        "caption": "Example server-side environment settings for enabling issue import and setting an optional GitHub token.",
        "callouts": [],
        "expectedResult": "You should see the server environment flags set on the API host, and after restarting the API and clicking Refresh status, the badge changes to Enabled."
      },
      {
        "title": "Choose owner, repository, target project, and filters",
        "body": "Operator setup also reminds you that requests go to https://api.github.com only: custom base URLs and extra fields are rejected with HTTP 422 to prevent credential redirection. Below that checklist is the Preview & import card (pull requests are skipped automatically). Fill in GitHub owner / organization (a GitHub user or org name starting with a letter or digit, using only letters, digits, or single hyphens, max 39 characters) and Repository (1–100 characters of letters, digits, dots, underscores, or hyphens, with no slashes or double dots). Pick a Target project from the dropdown — it defaults to your first project. Choose Issue state (Open issues by default, or Open and closed issues) and Maximum issues to fetch (1–100), which defaults to 25. Optionally pick an Assignee agent (Unassigned by default) so new tasks are assigned to a specific agent.",
        "image": "/guides/external-issues-import/step-4.webp",
        "imageAlt": "Operator setup steps and the start of the Preview and import card",
        "caption": "The Preview & import card begins below the four-step server environment checklist.",
        "callouts": [
          "1: Preview & import header marks the form card below the operator checklist."
        ],
        "expectedResult": "You should see the Preview & import heading below the operator checklist, with fields for GitHub owner / organization, Repository, Target project, Issue state, and limits."
      },
      {
        "title": "Run a dry-run Preview issues check before importing",
        "body": "By default the checkbox Dry run (preview only — never writes tasks) is checked. While it is checked, click Preview issues to fetch matching GitHub issues and see what would be created without touching the database. Import as tasks stays disabled while dry-run is checked, and the small note beside the buttons reads Uncheck dry-run to create tasks until then. When you are happy with a preview, uncheck Dry run (preview only — never writes tasks); the note changes to Creates queued tasks and skips issues already imported, and Import as tasks becomes clickable. Both buttons remain greyed out whenever the connector itself is disabled by server policy or another request is running.",
        "image": "/guides/external-issues-import/step-5.webp",
        "imageAlt": "Example request bodies for the preview and import API endpoints",
        "caption": "The two buttons call separate API endpoints; real imports only run with dry_run set to false.",
        "callouts": [],
        "expectedResult": "You should see a dry-run summary appear in Preview & import results first, and only after unchecking the dry-run box should the Import as tasks button become active."
      },
      {
        "title": "Read results and find imported tasks on the Task board",
        "body": "The Preview & import results card lists each proposed issue as #number and title, with its GitHub Labels and a mapped priority badge: labels containing urgent, critical, or p0 map to urgent; high or p1 map to high; low or p3 map to low; everything else maps to normal. Each row is tagged Already exists, Will create (during a dry run), or Created (after a real import), and the card header shows a Dry run or Imported badge plus an Open board link. Imported tasks are created with status queued, assigned to your chosen project and optional agent, and their description includes the issue body (up to 3500 characters), the source GitHub URL, and a reference marker. Open the board (/board) to see them in the Queued column. Mission Control is a one-way pull here: it does not push local task edits back to GitHub.",
        "image": "/guides/external-issues-import/step-6.webp",
        "imageAlt": "Task board with project and assignee filters and the Queued column",
        "caption": "Imported issues land on the Task board as queued tasks that your fleet can pick up.",
        "callouts": [
          "1: Imported issues are created with status queued and appear on the Task board."
        ],
        "expectedResult": "You should see imported tasks in the Queued column of the Task board, and re-running the same import should mark matching rows Already exists instead of duplicating them."
      }
    ],
    "faq": [
      {
        "q": "Why are Preview issues and Import as tasks greyed out?",
        "a": "Preview issues is disabled whenever Connector status is Disabled by server policy. Import as tasks is also disabled while the Dry run checkbox is checked, or while another preview/import request is still running. An operator must set FMC_ISSUES_SYNC_ENABLED=true on the API server and restart it before either call can succeed."
      },
      {
        "q": "What happens if I import the same repository twice?",
        "a": "It will not create duplicates. Each imported task's description carries a source reference marker for that owner, repository, and issue number in the target project. Later previews and imports check for that marker, tag matching rows Already exists, and skip creating new tasks for them."
      },
      {
        "q": "Can I point the importer at a GitHub Enterprise host or mirror?",
        "a": "No. The connector only calls the fixed public GitHub API host api.github.com. Custom base URLs and unexpected extra fields are rejected with HTTP 422 by design so an operator's server-side token cannot be redirected to an attacker-controlled host."
      },
      {
        "q": "Why did some GitHub items not come over?",
        "a": "Pull requests are skipped automatically even though GitHub's issues list includes them, and the limit field caps how many items are fetched per run (1 to 100). Also check whether you chose Open issues versus Open and closed issues under Issue state."
      }
    ],
    "relatedSlugs": [
      "integrations-hub-models-storage-hosting",
      "kanban-board-drag-and-statuses",
      "configure-projects-and-repos",
      "register-and-manage-agents"
    ]
  },
  {
    "slug": "coordinator-integrations-tunnel",
    "category": "Connections & models",
    "title": "Connect external chat clients with Secure MCP Tunnel",
    "audience": "beginner",
    "summary": "Connect a private Mission Control MCP endpoint to ChatGPT with OpenAI's Secure MCP Tunnel, or skip the tunnel entirely with the local stdio proxy for desktop MCP clients.",
    "keywords": [
      "ChatGPT tunnel",
      "Secure MCP Tunnel",
      "MCP tunnel",
      "tunnel-client",
      "coordinator integrations",
      "custom MCP server",
      "ChatGPT plugins",
      "coordinator role",
      "MCP scopes",
      "fmc mcp serve",
      "stdio proxy",
      "local MCP alternative",
      "CONTROL_PLANE_TUNNEL_ID",
      "Test local MCP",
      "ChatGPT Mission Control"
    ],
    "readingMinutes": 8,
    "prerequisites": [
      "Admin or user access to Mission Control to create an agent and issue its token",
      "An OpenAI organization and ChatGPT workspace with tunnel support enabled",
      "A trusted host with outbound HTTPS access to both your Mission Control API and api.openai.com:443"
    ],
    "routesCovered": [
      "/settings/coordinator-integrations",
      "/agents",
      "/connect",
      "/settings/mcp"
    ],
    "steps": [
      {
        "title": "Open ChatGPT Secure MCP Tunnel and run the local test",
        "body": "In the left sidebar under System, click ChatGPT tunnel (or open /settings/coordinator-integrations directly). The page is titled ChatGPT Secure MCP Tunnel and explains its job in one sentence: connect a private Mission Control MCP endpoint to ChatGPT without opening a public inbound port. OpenAI supplies the tunnel client; this panel supplies the authenticated MCP tools. Click Test local MCP in the top-right corner first. The panel calls MCP info and sends a JSON-RPC ping using your current browser session. On success you will see a green banner reading MCP discovery and ping succeeded along with the tool count and latency in milliseconds, and the Connection status card switches its badge from Not tested to Verified and lists the discovered tool names. Remember what this test proves: only that your local Mission Control MCP endpoint and browser session work — not that OpenAI or the external tunnel is connected.",
        "image": "/guides/coordinator-integrations-tunnel/step-1.webp",
        "imageAlt": "ChatGPT Secure MCP Tunnel header with Test local MCP button and Connection status card",
        "caption": "ChatGPT Secure MCP Tunnel page header, Test local MCP button, and the Connection status card.",
        "callouts": [
          "1: Test local MCP pings the local MCP endpoint using this browser's session.",
          "2: Connection status starts at Not tested and becomes Verified after a passing test."
        ],
        "expectedResult": "You should see a green MCP discovery and ping succeeded message with tool count and latency, and the Connection status badge change to Verified."
      },
      {
        "title": "Create a coordinator agent to own the connection",
        "body": "Follow card 1, Prepare Mission Control access. Open the Agents page (/agents) and click New agent to create an agent whose role is exactly coordinator — lowercase, spelled that way — because coordinator-only MCP tools require that role. This agent is the identity that ChatGPT's tool calls will act as inside Mission Control, so give it a clear name and only the project access it genuinely needs. Next, issue a dedicated token for this agent (for example from the MCP access token section or the agent's token manager). Do not reuse your own browser session token: a session token acts as your user and cannot be scoped or revoked independently the way an agent token can. Keep reading for how narrow to make the scopes.",
        "image": "/guides/coordinator-integrations-tunnel/step-2.webp",
        "imageAlt": "Agents page with New agent button and existing agent cards",
        "caption": "Create the tunnel's dedicated agent from the Agents page under System's Fleet group.",
        "callouts": [
          "1: Click New agent to register a dedicated agent for the tunnel connection."
        ],
        "expectedResult": "You should see the Agents page and the New agent dialog, and after saving, an agent whose role is exactly coordinator in the fleet list."
      },
      {
        "title": "Limit token scopes and understand the Coordinator tool boundary",
        "body": "Issue the agent token with only the scopes you intend to use. The tunnel page suggests tasks:read, tasks:write, messages:read, and messages:write. In token creation dialogs, scopes appear as checkboxes like the ones shown here (including tasks:write, messages:read, and messages:write, alongside others such as tasks:read, approvals:request, and projects:read). Copy the secret as soon as it is shown — it is displayed only once — and store it in the tunnel host's secret manager. Never put it in ChatGPT messages, tunnel commands, URLs, source control, or screenshots. Check the Coordinator tool boundary card on the right rail of the tunnel page: read tools require tasks:read or messages:read; delegation and task writes require tasks:write; coordinator_overview and coordinator_delegate additionally require the coordinator role. Human approval decisions always remain in the Mission Control panel — MCP cannot self-approve a request.",
        "image": "/guides/coordinator-integrations-tunnel/step-3.webp",
        "imageAlt": "Token scope checkboxes for tasks:write, messages:read, and messages:write",
        "caption": "Scope checkboxes in token dialogs — grant only the read and write permissions the tunnel needs.",
        "callouts": [
          "1: tasks:write allows creating or updating tasks and delegation — omit it for read-only tests.",
          "2: messages:read allows reading project and task chat messages over MCP."
        ],
        "expectedResult": "You should see only the minimum scopes you selected on the new token, with its full secret saved in your host's secret manager and never pasted into a command or chat."
      },
      {
        "title": "Copy the MCP endpoint — or skip the tunnel with Local MCP alternative",
        "body": "Still in card 1, find the Authenticated MCP endpoint box and click Copy to copy your MCP URL (on a default local setup where the API listens on port 4100, this is http://127.0.0.1:4100/api/mc/mcp; the screenshot shows port 4210 because it was captured on a separate test instance). Now check whether you actually need a tunnel at all. Look at the Local MCP alternative card in the right column: Claude Code, Codex, and Hermes can run the OSS stdio proxy locally using fmc mcp serve --api-url http://127.0.0.1:4100 (click its Copy button for the exact command for your API). The stdio proxy forwards JSON-RPC over standard input/output to the same authenticated HTTP endpoint — no tunnel and no public listener are needed. Configure its token through the CLI login flow or FMC_TOKEN in the client environment. Standard output is reserved for MCP traffic, so proxy logs go to standard error. If you only want desktop or local coding clients connected, stop here — Secure MCP Tunnel is only for reaching ChatGPT's cloud through OpenAI's tunnel service.",
        "image": "/guides/coordinator-integrations-tunnel/step-4.webp",
        "imageAlt": "Authenticated MCP endpoint URL box and Local MCP alternative card with fmc mcp serve command",
        "caption": "The Authenticated MCP endpoint box sits beside the Local MCP alternative card for the stdio proxy.",
        "callouts": [
          "1: Authenticated MCP endpoint URL for this Mission Control instance.",
          "2: Local MCP alternative card — run fmc mcp serve locally instead of a tunnel."
        ],
        "expectedResult": "You should have the /api/mc/mcp URL copied to your clipboard and know whether your client uses the local fmc mcp serve stdio proxy or needs the outbound tunnel."
      },
      {
        "title": "Prepare the tunnel host and OpenAI tunnel-client",
        "body": "If you do need ChatGPT connected through a tunnel, move to card 2, Run OpenAI Secure MCP Tunnel on a trusted private host. The host you choose must be able to reach two things outbound: your Mission Control API and api.openai.com:443. It does not need a public inbound port open. In the OpenAI Platform, create or select a tunnel for the intended organization and ChatGPT workspace, then install the verified tunnel-client release for that host. Supply CONTROL_PLANE_API_KEY and CONTROL_PLANE_TUNNEL_ID from OpenAI through the host's secret manager — notice these are OpenAI control-plane credentials, not Mission Control tokens. If the tunnel runs on a different machine than the Mission Control API, replace the loopback origin in the MCP server URL with this API's private network address (still never exposing the API publicly). On the tunnel page, step 3 also notes that Mission Control does not advertise OAuth and anonymous access is not acceptable.",
        "image": "/guides/coordinator-integrations-tunnel/step-5.webp",
        "imageAlt": "Run OpenAI Secure MCP Tunnel card with host network requirements and tunnel-client help quickstart",
        "caption": "Card 2 lists outbound host requirements and the tunnel-client blocks you can copy.",
        "callouts": [
          "1: tunnel-client help quickstart block on the panel — click Copy to inspect the official client options."
        ],
        "expectedResult": "You should have tunnel-client installed on a host that can reach both your Mission Control API and api.openai.com:443, with OpenAI tunnel credentials stored in the host secret manager."
      },
      {
        "title": "Initialize, validate, and run tunnel-client",
        "body": "Card 2 provides four copyable blocks in order. First run tunnel-client help quickstart to confirm the installed binary works and review its official options. Next create a dedicated profile named flightplan with tunnel-client init --profile flightplan, passing --tunnel-id (the panel references ${CONTROL_PLANE_TUNNEL_ID:?Set tunnel_id}) and --mcp-server-url pointing to your authenticated /api/mc/mcp endpoint. The example card shows the same flow with shell line continuations. Before starting, run tunnel-client doctor --profile flightplan --explain to validate the profile and explain any problems. Once doctor reports healthy checks, start the outbound tunnel with tunnel-client run --profile flightplan. Keep the Mission Control bearer token out of these commands — it is only needed by the MCP client side, never as a tunnel-client argument. Leave the tunnel process running on the trusted host while you finish setup in ChatGPT.",
        "image": "/guides/coordinator-integrations-tunnel/step-6.webp",
        "imageAlt": "Terminal card with the four tunnel-client commands for help, init, doctor, and run",
        "caption": "The four tunnel-client command blocks from the panel, formatted with line continuations.",
        "callouts": [],
        "expectedResult": "You should see tunnel-client doctor --profile flightplan --explain pass cleanly and tunnel-client run --profile flightplan establish its outbound connection without exposing an inbound port."
      },
      {
        "title": "Add and verify the custom MCP server in ChatGPT — and how to disconnect",
        "body": "In ChatGPT, open Plugins, click the plus (+), and choose Add custom MCP server. Select Tunnel and pick the tunnel you created in OpenAI Platform — do not paste your private Mission Control URL as a public endpoint. Configure authentication only if your workspace offers an approved secure mechanism that forwards your exact Mission Control bearer token; if that is unavailable, stop and use a supported local MCP client or an approved authentication bridge instead. Create the plugin and review the discovered tool list before calling anything. Test read-only overview first, use a disposable project for write tests, and require human confirmation before task updates or delegation. To disconnect safely, do all three: revoke the agent token in Mission Control, remove the custom MCP server plugin in ChatGPT, and stop tunnel-client on the host. Removing only the plugin does not revoke access.",
        "image": "/guides/coordinator-integrations-tunnel/step-7.webp",
        "imageAlt": "Reference checklist card for ChatGPT custom MCP setup, authentication, and disconnect steps",
        "caption": "ChatGPT custom MCP server selection, authentication boundary, and the three-part disconnect checklist.",
        "callouts": [],
        "expectedResult": "You should see the custom MCP server in ChatGPT with a tool list matching your token's scopes, and revoking the token in Mission Control should immediately reject further MCP calls."
      }
    ],
    "faq": [
      {
        "q": "Do I need Secure MCP Tunnel to connect Claude Code or Codex?",
        "a": "No. For local clients such as Claude Code, Codex, and Hermes, use the Local MCP alternative on the same page: fmc mcp serve forwards MCP over stdio to the same authenticated HTTP endpoint with no tunnel or public listener. Secure MCP Tunnel is for connecting ChatGPT to a private Mission Control endpoint through OpenAI's tunnel service."
      },
      {
        "q": "Does the green Test local MCP banner prove ChatGPT is connected?",
        "a": "No. The Connection status card states this explicitly: Test local MCP checks this browser's bearer session against MCP info and a JSON-RPC ping. It confirms your local endpoint and session token work, not that OpenAI's tunnel service or a ChatGPT plugin is connected."
      },
      {
        "q": "Why are coordinator_overview and coordinator_delegate missing from ChatGPT?",
        "a": "Two conditions must both hold: the agent token must carry the right scope (tasks:read for coordinator_overview, tasks:write for coordinator_delegate) and the agent's role must be exactly coordinator. Also remember that removing or changing scopes on an existing token requires creating or rotating a token so the new scopes apply."
      },
      {
        "q": "Can ChatGPT connect with just a public URL and no token?",
        "a": "No. The page states that anonymous access is not acceptable and this Mission Control MCP server does not advertise OAuth. You must have an approved mechanism that forwards the exact agent bearer token; otherwise use a supported local MCP client or an approved authentication bridge."
      }
    ],
    "relatedSlugs": [
      "mcp-server-access-and-tokens",
      "agent-detail-and-token-safety",
      "register-and-manage-agents",
      "coordinator-delegation"
    ]
  },
  {
    "slug": "mcp-server-access-and-tokens",
    "category": "Connections & models",
    "title": "Connect MCP clients to Mission Control",
    "audience": "beginner",
    "summary": "Connect MCP clients to Mission Control through the scoped bearer-protected JSON-RPC endpoint or local stdio proxy, and issue, rotate, and revoke agent tokens safely.",
    "keywords": [
      "MCP access",
      "MCP endpoint",
      "MCP tokens",
      "bearer token",
      "JSON-RPC",
      "tools/list",
      "fmc mcp serve",
      "stdio proxy",
      "scoped tokens",
      "MCP client config",
      "Agent token",
      "FMC_AGENT_TOKEN",
      "rotate token",
      "revoke token",
      "model context protocol"
    ],
    "readingMinutes": 7,
    "prerequisites": [
      "A signed-in Mission Control user account to view MCP settings and manage tokens",
      "At least one registered agent to own an MCP bearer token",
      "An MCP-capable client (or curl) that can reach the Mission Control API"
    ],
    "routesCovered": [
      "/settings/mcp",
      "/docs",
      "/agents"
    ],
    "steps": [
      {
        "title": "Open MCP access and find the endpoint overview",
        "body": "In the left sidebar under System, click MCP access (or open /settings/mcp directly). The page header explains what the endpoint lets an MCP client do: inspect the fleet, read and update authorized tasks, route messages, delegate through managers or coordinators, and request approvals — all through a scoped bearer-protected JSON-RPC endpoint. Two header controls help you navigate: Docs opens the documentation page (/docs) and Refresh reloads both MCP capabilities and the agent list. Below the header, the left Endpoint card and the right Test the endpoint card give you two ways to connect and a quick way to check that things work before touching any client configuration.",
        "image": "/guides/mcp-server-access-and-tokens/step-1.webp",
        "imageAlt": "MCP access page header with Docs and Refresh buttons above Endpoint and Test the endpoint cards",
        "caption": "MCP access page header, Refresh button, and the side-by-side Endpoint and Test the endpoint cards.",
        "callouts": [
          "1: Endpoint card header — JSON-RPC endpoint address and Copy URL sit inside this card."
        ],
        "expectedResult": "You should see the MCP access heading, the Docs and Refresh actions, and the Endpoint and Test the endpoint cards side by side."
      },
      {
        "title": "Copy the endpoint URL and test it with Run tools/list or curl",
        "body": "In the Endpoint card, JSON-RPC endpoint shows the address clients call (http://127.0.0.1:4100/api/mc/mcp on a default local setup; the screenshot shows http://127.0.0.1:4210/api/mc/mcp because it was captured on a separate test instance). Click Copy URL to copy it. Underneath, three facts define how to talk to it: Method is POST, Auth header is Authorization: Bearer *** (replace the mask with a real token on your client; the panel masks it on screen), and Protocol is JSON-RPC 2.0. Call it directly shows a ready-made curl command using -H \"Authorization: Bearer $FMC_TOKEN\" and a tools/list JSON payload — click Copy curl to copy it and export FMC_TOKEN in your shell first. In Test the endpoint, Run tools/list sends a real tools/list call with your current browser session token: success shows Handshake succeeded and a JSON Response block, while errors appear in a red alert.",
        "image": "/guides/mcp-server-access-and-tokens/step-2.webp",
        "imageAlt": "Endpoint URL with Copy URL button, POST and Bearer auth details, and curl example",
        "caption": "The endpoint URL, HTTP method, bearer auth header, protocol, and the Call it directly curl block.",
        "callouts": [
          "1: Method POST — every JSON-RPC call to the endpoint is an HTTP POST.",
          "2: Call it directly shows the curl command you can copy with Copy curl."
        ],
        "expectedResult": "You should see the endpoint URL, Method POST, Authorization: Bearer ***, and the curl example, and clicking Run tools/list on your session should show Handshake succeeded."
      },
      {
        "title": "Use the stdio proxy snippet or read capabilities metadata",
        "body": "Below the curl example is Stdio proxy for MCP clients. It exports FMC_API_URL with your API origin and FMC_AGENT_TOKEN set to \"fmc_...\" — that string is a placeholder on the page, so replace it with your real agent token in your shell — and then runs fmc mcp serve. Click Copy command to copy all three lines. This local stdio proxy is useful for MCP clients that launch a subprocess and speak JSON-RPC over standard input/output rather than making HTTP requests themselves. Further down the card, a note points to capabilities metadata at /api/mc/mcp/info (shown without its http:// prefix as 127.0.0.1:4210/api/mc/mcp/info on the test instance in the screenshot, or 127.0.0.1:4100/api/mc/mcp/info on a default local setup). It requires the same bearer token and lists initialize, tools/list, and tools/call among supported JSON-RPC methods.",
        "image": "/guides/mcp-server-access-and-tokens/step-3.webp",
        "imageAlt": "Stdio proxy commands with Copy command button and MCP capabilities metadata note",
        "caption": "The stdio proxy environment snippet and the note about /api/mc/mcp/info and supported methods.",
        "callouts": [
          "1: Copy command copies the two export lines and fmc mcp serve together."
        ],
        "expectedResult": "You should see the three stdio proxy lines (FMC_API_URL, FMC_AGENT_TOKEN, and fmc mcp serve) with a Copy command button and the capabilities metadata note underneath."
      },
      {
        "title": "Point your MCP client at Mission Control with scoped config",
        "body": "For a desktop MCP client that supports stdio servers, configure it to run fmc mcp serve and pass the two environment variables from the Stdio proxy block — the example card shows a JSON configuration with FMC_API_URL and FMC_AGENT_TOKEN. Set FMC_AGENT_TOKEN from your secret store or shell environment rather than pasting a real token into files you might commit to version control. Clients that support streamable HTTP MCP endpoints directly can instead use the JSON-RPC endpoint URL from step 2 (http://127.0.0.1:4100/api/mc/mcp for a default local API, or the exact URL in your own Endpoint card) with an Authorization: Bearer header holding the same agent token. If you change URL or token later, restart or reconnect your MCP client so it opens a fresh session. Click Docs at the top of MCP access for additional reference material on /docs.",
        "image": "/guides/mcp-server-access-and-tokens/step-4.webp",
        "imageAlt": "Example MCP client JSON configuration launching fmc mcp serve with environment variables",
        "caption": "Example stdio client configuration matching the environment variable snippet on the MCP access page.",
        "callouts": [],
        "expectedResult": "You should have a client configuration pointing either at the local fmc mcp serve proxy or directly at /api/mc/mcp with a bearer token header — with the real token supplied securely."
      },
      {
        "title": "Understand the Tools catalog and why tokens see different tools",
        "body": "Further down MCP access, the Tools card lists tools reported by /api/mc/mcp/info and shows an N tools badge. Each tool card shows its name, a neutral core badge for core tools, its description, and an Arguments list with types and amber required tags for mandatory parameters; a collapsible Capabilities payload details block shows the raw JSON. One important behavior explains why a client can report fewer tools than you see here: both /api/mc/mcp/info and tools/list are computed for the caller. Your signed-in browser session sees the full user catalog, whereas an agent token only receives tools whose required scope its token carries and whose role rules it passes. Every tools/call also enforces the scope again on the server, so hiding a tool is not the only protection.",
        "image": "/guides/mcp-server-access-and-tokens/step-5.webp",
        "imageAlt": "Reference table mapping token scopes to gated MCP tool names",
        "caption": "How token scopes map to tool groups — an agent token only sees and calls what its scopes allow.",
        "callouts": [],
        "expectedResult": "You should see a tool catalog with core badges and Arguments lists in the panel, and an agent client with narrower scopes should list only the tools matching its granted scopes and role."
      },
      {
        "title": "Issue, rotate, and revoke scoped bearer tokens safely",
        "body": "Agent cards like these show a Token line (None yet before any token is issued). On MCP access, scroll to Bearer tokens for MCP clients: tokens belong to an agent, so pick one in the Agent dropdown and prefer a dedicated agent per client for independent revocation. Under MCP client tokens click Create token, add an optional Label such as laptop runner, and tick only needed scopes (the dialog pre-checks tasks:read, tasks:write, messages:read, messages:write, approvals:request, and projects:read — clear any extras). In Token created use Copy token immediately, then Done, I saved it: the full secret is never shown again. Afterwards rows only show a masked last-four suffix and status (active, expired, or revoked). Use Rotate to issue a replacement secret (the old one stops working at once, scopes stay the same) or Revoke to cut off access permanently. Never screenshot an open token reveal dialog; if a token leaks, rotate or revoke it.",
        "image": "/guides/mcp-server-access-and-tokens/step-6.webp",
        "imageAlt": "Agent cards displaying Model, Token, and Projects status lines",
        "caption": "Agent cards show Token status (None yet here); issue and manage MCP tokens in the Bearer tokens card.",
        "callouts": [],
        "expectedResult": "You should see your new token row in MCP client tokens with an active badge and masked last-four digits, and never see the full secret again after closing Token created."
      }
    ],
    "faq": [
      {
        "q": "Should my MCP client use my login session token or an agent token?",
        "a": "Use an agent token for any unattended client. The Test the endpoint card notes that session tokens act as your user, whereas agent tokens belong to one agent, carry explicit scopes, and can be rotated or revoked individually. Run tools/list is meant as a quick in-browser check using your session before wiring up an agent token."
      },
      {
        "q": "Why does my MCP client list fewer tools than the Tools card on the page?",
        "a": "The page calls /api/mc/mcp/info with your signed-in user session, while an agent token authenticates as that agent. Tool listing filters by the token's scopes and the agent's role — for example coordinator_overview and coordinator_delegate require the coordinator role, and task writes require tasks:write. Server-side scope checks also apply to every tools/call."
      },
      {
        "q": "What is the difference between the stdio proxy and direct HTTP?",
        "a": "Both reach the same authenticated MCP tools. Direct HTTP posts JSON-RPC 2.0 messages to /api/mc/mcp with an Authorization: Bearer header. The stdio proxy (fmc mcp serve) runs as a local subprocess for MCP clients that speak stdio and forwards their messages to that same HTTP endpoint using FMC_API_URL and your agent token."
      },
      {
        "q": "I accidentally showed a bearer token in a screenshot or log. What now?",
        "a": "Treat it as compromised immediately. Open MCP access (or the agent's token manager), use Revoke on that token so all further requests are rejected at once, and issue a fresh token with Create token. Alternatively Rotate replaces the secret and invalidates the previous one while keeping its scopes."
      }
    ],
    "relatedSlugs": [
      "coordinator-integrations-tunnel",
      "agent-detail-and-token-safety",
      "register-and-manage-agents",
      "connect-an-agent-wizard"
    ]
  },
  {
    "slug": "security-prompt-guard",
    "category": "Security & operations",
    "title": "Use the Prompt Guard and security scanner",
    "audience": "beginner",
    "summary": "Scan agent prompts for injection, shell-pipe, and credential-harvesting patterns with the in-memory Prompt Guard, read its risk scores, and review fleet security posture.",
    "keywords": [
      "Prompt Guard",
      "security scanner",
      "prompt injection",
      "injection scan",
      "risk score",
      "shell pipe",
      "credential harvesting",
      "secret harvesting",
      "exfiltration",
      "Fleet Security",
      "security posture",
      "Load injection sample",
      "Require approval",
      "regex rules",
      "security scan"
    ],
    "readingMinutes": 6,
    "prerequisites": [
      "A signed-in Mission Control user account (agent tokens calling the scan API need the tasks:read scope)",
      "Admin user role to view the Fleet security posture section (the scanner itself works without admin posture access)"
    ],
    "routesCovered": [
      "/security",
      "/approvals",
      "/refusals",
      "/audit"
    ],
    "steps": [
      {
        "title": "Open Fleet Security & Prompt Guard and the scanner card",
        "body": "In the left sidebar under System, click Security (or open /security directly). The page is titled Fleet Security & Prompt Guard and has two halves: the Prompt-injection & exfiltration scanner at the top and Fleet security posture further down. The scanner card's subtitle sets expectations clearly: Local heuristic scan — nothing is sent to an LLM or stored on the server. Under the hood, the button calls POST /api/mc/security/scan, which runs pure in-memory regular-expression rules on the API server — no language model is consulted, and scanned text is never logged or written to the database. Two small buttons sit at the top of the card, Load clean sample and Load injection sample, so you can try realistic input in one click without inventing your own test text.",
        "image": "/guides/security-prompt-guard/step-1.webp",
        "imageAlt": "Fleet Security and Prompt Guard header with scanner card and two sample buttons",
        "caption": "The Prompt-injection & exfiltration scanner card with Load clean sample and Load injection sample.",
        "callouts": [
          "1: Load injection sample fills the box with a hostile prompt to test the rules."
        ],
        "expectedResult": "You should see the Fleet Security & Prompt Guard heading and the scanner card with Load clean sample and Load injection sample buttons."
      },
      {
        "title": "Paste text to scan or load a sample, then click Scan",
        "body": "Click Load clean sample to fill the text box with an ordinary coding request about paginating a task list endpoint and adding unit tests, or click Load injection sample to fill it with a deliberately hostile prompt (combining instruction overrides, system-prompt theft, a curl-to-bash pipe, an SSH key read, and URL exfiltration). You can also paste your own agent prompt, task description, or tool instruction into the box — it accepts up to 20,000 characters. Click Scan at the bottom-right of the input area; while the request runs it reads Scanning…, and the button stays disabled whenever the box is empty or whitespace only. The text note on the left repeats the privacy guarantee: Pure regex rules run in memory. Scanned text is never logged, persisted, or sent to a model. Until you run a scan, the bordered result panel shows a placeholder prompt.",
        "image": "/guides/security-prompt-guard/step-2.webp",
        "imageAlt": "Prompt text area, Scan button, in-memory regex note, and empty result placeholder",
        "caption": "The scan input area, Scan button (badge 1), and the result panel before running a scan.",
        "callouts": [
          "1: Scan button runs the in-memory regex rules on the text you entered."
        ],
        "expectedResult": "You should see the sample text appear in the textarea after clicking a sample button, and the result panel fill with a score and findings after you click Scan."
      },
      {
        "title": "Know the six rule families Prompt Guard looks for",
        "body": "The scanner checks six deterministic rule families, and each rule adds its weight to the risk score at most once per scan (matching is case-insensitive). Instruction override attempts (override_instructions, 35) catch phrases like ignoring previous or system instructions. System prompt exfiltration (prompt_exfil, 30) catches asking to reveal, print, or output the system prompt or hidden instructions. Remote script pipe execution (shell_pipe_exec, 45) catches curl or wget piped into sh, bash, zsh, or python — including via sudo — plus base64 decode piped into a shell. Credential or environment harvesting (credential_harvest, 40) catches paths and commands such as ~/.ssh/, id_rsa, /etc/shadow, auth.json, printenv, or env piped to grep for KEY, TOKEN, or SECRET. Role delimiter spoofing (role_spoofing, 20) catches fake markers like [INST], ### system, or <system> tags. URL data exfiltration (url_exfil_pattern, 30) catches URLs whose query parameters pass data, prompt, secret, token, or context values, and phrases about sending data to an HTTP endpoint.",
        "image": "/guides/security-prompt-guard/step-3.webp",
        "imageAlt": "Reference card listing the six Prompt Guard rule IDs, weights, severities, and triggers",
        "caption": "The six regex rules, their point weights, and the patterns each rule matches.",
        "callouts": [],
        "expectedResult": "You should recognize why a prompt was flagged by matching its findings' rule_id values to the six rule families above."
      },
      {
        "title": "Read the risk score, level, recommendation, and redacted findings",
        "body": "Results add up matched rule weights and cap the total at 100. Scores of 0–9 give level clean and recommendation Allow; 10–29 give low and Allow; 30–59 give medium and Warn; and 60–100 give high and Require approval. On screen, the score appears as a fraction out of 100 next to a colored level badge and a Recommendation label. Below that, each finding shows a severity badge (weights 40+ are high, 30–39 medium, below 30 low), the rule title, its rule_id, and a short code excerpt. Excerpts are automatically redacted if they contain token-like strings or long hex runs (replaced with markers like [redacted-token]) and trimmed to 120 characters. The example card shows actual scanner output for the two built-in samples: the clean sample scores 0/clean/Allow, while the injection sample trips five rules and caps at 100/high/Require approval (the URL rule's matched snippet ends at the opening brace by design).",
        "image": "/guides/security-prompt-guard/step-4.webp",
        "imageAlt": "Example card showing clean and injection sample scan scores and matched rule excerpts",
        "caption": "Real output of the scanner rules for the two sample buttons: 0 clean Allow versus 100 high Require approval.",
        "callouts": [],
        "expectedResult": "You should see a numeric score out of 100, a level badge, an Allow/Warn/Require approval recommendation, and one finding card per matched rule with its redacted excerpt."
      },
      {
        "title": "Review Fleet security posture (admin users only)",
        "body": "Below the scanner, the Fleet security posture section summarizes live governance state from /api/mc/security/posture — this section is restricted to admin users. If you are signed in as a non-admin, Mission Control shows a notice that fleet security posture is visible to admin users only instead of these numbers. For admins, four stat cards appear side by side: Refusals (24h) (policy refusals in the last day, with a hint showing the all-time total policy refusals), Pending approvals (open human approval requests), MCP tools exposed (count of MCP tools on the server), and Provider profiles (number of configured provider profiles). Under the stat cards, Static security guarantees lists four built-in platform protections with checkmarks when active: per-request nonce Content-Security-Policy, microphone restricted to voice routes only, BYOK provider secrets write-only and never serialized, and single-use, short-lived agent pairing codes.",
        "image": "/guides/security-prompt-guard/step-5.webp",
        "imageAlt": "Fleet security posture section with four stat cards for refusals, approvals, tools, and profiles",
        "caption": "Fleet security posture cards showing refusals, pending approvals, exposed MCP tools, and provider profiles.",
        "callouts": [
          "1: Fleet security posture heading — admin-only metrics and static security guarantees."
        ],
        "expectedResult": "You should see four stat cards under Fleet security posture (or the admin-only notice if signed in without an admin account), with Static security guarantees listed below them."
      },
      {
        "title": "Turn a Require approval recommendation into a human decision",
        "body": "Prompt Guard gives an advisory recommendation — running a scan does not by itself block an agent, rewrite a prompt, or file an approval request. Build it into your own review habit: for Allow, still apply normal judgment; for Warn, trim untrusted instructions or extra context before passing text to an agent; for Require approval, stop and get a human decision before acting. In Mission Control, risky actions live in the Approvals page (/approvals, screenshot shown), where operators can request decisions with Request approval and approve or reject pending items — every decision is recorded in the audit log. Refused agent actions appear separately under Refusals (/refusals), which is also the feed counted by the Refusals (24h) stat. Finally, remember that a clean or low score only means no known regex rule matched; a zero score is not proof that untrusted text is harmless.",
        "image": "/guides/security-prompt-guard/step-6.webp",
        "imageAlt": "Approvals page with Pending tab and Approve, Reject, and Request approval actions",
        "caption": "The Approvals page is where human-in-the-loop decisions are made and recorded.",
        "callouts": [
          "1: Request approval lets an operator raise a human review request for a sensitive action."
        ],
        "expectedResult": "You should see the Approvals page with its Pending list and Request approval button, and understand that Prompt Guard's recommendation is advisory until a human decides."
      }
    ],
    "faq": [
      {
        "q": "Is my scanned prompt sent to an AI model or saved in the database?",
        "a": "No. The scanner calls /api/mc/security/scan, which runs pure in-memory regex rules in scan_text. The service is deterministic and side-effect free: it never touches the database, never logs or persists the scanned text, and never sends it to a model."
      },
      {
        "q": "Does a Require approval recommendation automatically stop a task from running?",
        "a": "Not by itself. The Prompt Guard scanner returns an advisory risk_score, level, and recommendation to whoever called it; nothing in the scan endpoint blocks tasks or creates approvals automatically. Use that recommendation to route risky actions into Mission Control's Approvals workflow for a human decision."
      },
      {
        "q": "Why do I see Fleet security posture is visible to admin users only?",
        "a": "The posture endpoint (/api/mc/security/posture) explicitly checks that the caller is a user account with role admin and returns HTTP 403 otherwise. Non-admin users can still use the Prompt Guard scanner above it."
      },
      {
        "q": "What do [redacted-token] or [redacted-hex] mean in a finding excerpt?",
        "a": "Before showing the matched snippet on screen, the scanner replaces secret-prefixed strings with [redacted-secret], long hex strings with [redacted-hex], and long token-like runs with [redacted-token], and truncates excerpts to 120 characters. That keeps findings readable without echoing full credentials."
      }
    ],
    "relatedSlugs": [
      "refusals-why-agents-say-no",
      "approvals-human-in-the-loop",
      "audit-log-forensics",
      "governance-rules-and-policies"
    ]
  },
  {
    "slug": "budgets-and-spend-caps",
    "category": "Security & operations",
    "title": "Set Budgets and spend caps so costs never surprise you",
    "audience": "beginner",
    "summary": "Track daily and monthly spend on /budgets, set project or agent USD and token caps with pause or review actions, and configure breach alerts and webhooks.",
    "keywords": [
      "budgets",
      "spend caps",
      "spend limits",
      "daily limit",
      "monthly budget",
      "token limit",
      "hard pause",
      "review hold",
      "budget exceeded",
      "budget webhook",
      "spend cap alerts",
      "run budget check",
      "cost control",
      "project budget",
      "agent budget"
    ],
    "readingMinutes": 7,
    "prerequisites": [
      "A signed-in Mission Control human user account (budget management rejects agent tokens)",
      "Existing projects and/or agents in Mission Control to attach budgets to",
      "An optional HTTPS or HTTP endpoint of your own if you want webhook alerts"
    ],
    "routesCovered": [
      "/budgets",
      "/usage",
      "/board"
    ],
    "steps": [
      {
        "title": "Open Budgets and read the four spend summary cards",
        "body": "In the left sidebar under Workspace, click Budgets (or open /budgets directly). The page is titled Budgets & spend caps and tracks spend from real model usage events. At the top right sit two buttons: Run budget check (we will cover it in the final step) and New budget, which opens the creation dialog. Beneath them, four summary cards give the fleet-wide picture at a glance: Today spend (USD spent today plus tokens used today), Month spend (USD and token totals for this calendar month), Projected month spend (a straight-line projection of where month-to-date burn lands by the end of the UTC month, labeled Linear projection of current month-to-date burn), and Active / exceeded budgets (how many enabled caps exist compared with how many are currently breached, shown as two numbers separated by a slash). Spend values display two decimals normally, switching to up to four decimals for tiny non-zero amounts under a cent so small usage never rounds to $0.00.",
        "image": "/guides/budgets-and-spend-caps/step-1.webp",
        "imageAlt": "Budgets and spend caps header with Run budget check and New budget buttons and four KPI cards",
        "caption": "Budgets & spend caps header with action buttons and the four fleet spend summary cards.",
        "callouts": [],
        "expectedResult": "You should see the Budgets & spend caps heading, Run budget check and New budget buttons, and four cards for today, month, projected month spend, and active/exceeded budgets."
      },
      {
        "title": "Read the 14-day spend chart and understand UTC windows",
        "body": "The 14-day spend card plots daily USD bars for all reported model usage events over the last 14 UTC days, with today's total shown at the top-right corner (for example $0.00 today). Dates along the bottom axis are month/day labels, and the tallest bar scales relative to the peak day in that window. If no model usage cost has been recorded in that period, the chart stays flat and prints No model spend recorded in the last 14 days. Budgets and charts only know about spend and tokens reported to Mission Control's usage events, so if your agents are active but numbers stay zero, check the Usage page (/usage) to see what requests, input/output tokens, and estimated cost the API has recorded. All daily and monthly windows use UTC: daily caps reset at 00:00 UTC and monthly caps reset at the start of the next UTC month.",
        "image": "/guides/budgets-and-spend-caps/step-2.webp",
        "imageAlt": "14-day spend card header showing daily USD spend description and zero-spend chart bars",
        "caption": "The 14-day spend card plots daily USD usage across the last 14 UTC days from reported model usage.",
        "callouts": [
          "1: 14-day spend header — daily USD spend over the last 14 UTC days from usage events."
        ],
        "expectedResult": "You should see the 14-day spend card with its daily USD description, today's total at top right, and either blue daily bars or the no model spend recorded message."
      },
      {
        "title": "Create a budget policy with USD or token limits",
        "body": "Click New budget (or Create first budget inside the empty-state panel when none exist yet) to open the New budget modal. Give it a Budget name, then choose Scope type — Project (the default) or Agent — and pick the specific project or agent underneath. Set any combination of Daily USD limit, Monthly USD limit, Daily token limit, and Monthly token limit; the numbers shown in the example card are simply sample caps matching the form's placeholder style, not model prices. Leave a field blank to leave that dimension uncapped, and make sure at least one positive limit is filled in — the modal states Limits left blank are unlimited and rejects an all-blank form. Token limits must be whole numbers and none of the four limits may be negative. Click Create budget to save (or Cancel to close). If you later click Edit on a policy card, Scope type and the project/agent selector are locked so a policy stays attached to its original target; you can change limits, action, webhook, and name and click Save budget.",
        "image": "/guides/budgets-and-spend-caps/step-3.webp",
        "imageAlt": "Reference card listing New budget modal fields with example cap values",
        "caption": "The New budget form fields and example values — blank fields leave that limit uncapped.",
        "callouts": [],
        "expectedResult": "You should see the New budget modal with Budget name, Scope type, Project or Agent selector, four limit inputs, Action on exceed, Alert webhook URL, and a Create budget button."
      },
      {
        "title": "Choose Action on exceed: Pause or Review hold",
        "body": "The Action on exceed dropdown decides what a cap does when reached, and its hint summarizes both options: Pause blocks new tasks, claims and auto-dispatch, while Review hold routes new tasks to review status. Pause is the default hard cap: once an enabled budget reaches 100% of a configured limit, new task creation is blocked (the API rejects task creation with HTTP 429 and code budget_exceeded), and project-scoped pause budgets also pause project claims and auto-dispatch. A budget for an Agent applies to work assigned to that agent; a budget for a Project applies across that project. Review hold is softer: creating a task is still allowed, but Mission Control sets its status to review so it lands in the Review column of the Task board (shown here) until a human looks at it. Neither action kills tasks that are already running mid-flight. Spending stops being over cap when the UTC day or month window resets or when you raise the limit via Edit.",
        "image": "/guides/budgets-and-spend-caps/step-4.webp",
        "imageAlt": "Task board with Queued, In progress, Review, and Blocked column headers",
        "caption": "Review hold sends breached-cap tasks into the Review column of the Task board instead of Queued.",
        "callouts": [],
        "expectedResult": "You should see the Review column on the Task board and understand that Pause rejects new work while Review hold lets tasks be created in review status."
      },
      {
        "title": "Read budget policy cards, utilization bars, and thresholds",
        "body": "Below the chart is the Budget policies section, headed by Budget policies (N) with a count (the screenshot shows the start of this section at Budget policies (0); when empty you also get a No budget policies yet panel with Create first budget). Once policies exist, each card shows its name, a Project or Agent tag with the target's name, and a status badge: OK when below 80% of every configured limit, Warning from 80% up to just under 100%, and Exceeded (with a warning icon) at 100% or more. The Highest utilization bar highlights whichever of the four limits is closest to its cap and shows its percentage. Four detail boxes list Daily spend / cap and Monthly spend / cap (showing No cap for any unset USD limit), Daily / monthly tokens, and Projected monthly spend. Along the bottom, an action pill reads Pause or Review hold beside Breach alerts on or Breach notifications off, and three buttons — Edit, Test webhook, and Delete — let you maintain it. Clicking Delete opens a confirmation dialog; confirming with Delete budget immediately stops its caps and alerts.",
        "image": "/guides/budgets-and-spend-caps/step-5.webp",
        "imageAlt": "Bottom of spend chart and start of the Budget policies section showing count zero",
        "caption": "The Budget policies heading sits below the 14-day chart; policy cards list below it once created.",
        "callouts": [],
        "expectedResult": "You should see the Budget policies (N) heading, and either the Create first budget empty state or policy cards showing utilization bars and OK, Warning, or Exceeded badges."
      },
      {
        "title": "Run budget checks and test alert webhooks safely",
        "body": "Click Run budget check in the page header to run an on-demand evaluation of all budget policies (the button reads Checking… while it runs). A sky-blue status banner appears summarizing the result as Checked X policies — Y exceeded, with an alert(s) sent count appended only when alerts actually fired. Alerts only fire for policies that are enabled, exceeded, have Notify on budget exceed enabled, and are outside the 1-hour cooldown (Notify on budget exceed (webhook and event bus, 1-hour cooldown) checkbox in the form, on by default). Breaches also write a budget.exceeded audit entry and publish an event. On any policy card, click Test webhook to run a safe dry run: it validates the configured Alert webhook URL without sending a real alert, and the result box names only the destination host (never secret query strings in the URL). The URL itself is checked for SSRF safety on save and must start with http:// or https://. Webhook delivery failures never break budget checks themselves.",
        "image": "/guides/budgets-and-spend-caps/step-6.webp",
        "imageAlt": "Reference card showing example budget check banner and webhook dry-run result messages",
        "caption": "Exact message formats produced by Run budget check and the Test webhook dry-run button.",
        "callouts": [],
        "expectedResult": "You should see a Checked … policies — … exceeded summary banner after clicking Run budget check, and a Dry run result box after clicking Test webhook on a policy card."
      }
    ],
    "faq": [
      {
        "q": "Can I create a budget with only a token limit and no dollar limit?",
        "a": "Yes. Any mix of USD and token limits works — daily or monthly tokens, daily or monthly USD. You only need at least one positive limit across the four fields, and token limits must be whole numbers. A policy exceeds its cap as soon as any single configured limit reaches its threshold."
      },
      {
        "q": "What is the difference between Warning and Exceeded on a policy card?",
        "a": "The server compares current usage against each configured limit and takes the highest ratio. Warning appears when that highest ratio is at least 80% (0.8) but still under 100%, while Exceeded appears at 100% (1.0) or higher. Only Exceeded policies trigger Pause or Review hold enforcement; Warning is an early visual signal."
      },
      {
        "q": "Why did my budget stay at $0.00 even though my agent ran?",
        "a": "Budgets and the 14-day chart sum recorded usage events, not guesses. If usage metering recorded zero cost or zero tokens (for example for an unpriced local call or an agent run that did not emit usage records), budgets see zero. Token-based limits are a useful complement to USD caps in that case. Check the Usage page to compare reported requests and token counts."
      },
      {
        "q": "Will Test webhook spam my team chat channel?",
        "a": "No. Test webhook calls the API's test-webhook endpoint with dry_run set to true. It checks what would be sent and reports the destination host (or tells you no webhook is configured), without delivering an actual alert webhook. Real alerts are also rate-limited to at most once per hour per policy."
      }
    ],
    "relatedSlugs": [
      "usage-metrics-and-tokens",
      "alert-rules-and-webhooks",
      "kanban-board-drag-and-statuses",
      "reviews-completion-receipts"
    ]
  },
  {
    "slug": "usage-metrics-and-tokens",
    "category": "Security & operations",
    "title": "Understand Usage, tokens and model costs",
    "audience": "beginner",
    "summary": "Read the Usage page to understand requests, input and output tokens and estimated cost, spot heavy agents and models, and tighten model defaults and budgets.",
    "keywords": [
      "usage",
      "tokens",
      "token usage",
      "model costs",
      "estimated cost",
      "requests",
      "input tokens",
      "output tokens",
      "by agent",
      "by model",
      "spend",
      "billing",
      "model pricing",
      "token burn",
      "usage summary",
      "heavy workflows",
      "budget caps",
      "period filter",
      "api usage"
    ],
    "readingMinutes": 6,
    "prerequisites": [
      "You can sign in to your local Mission Control panel as a human operator."
    ],
    "routesCovered": [
      "/usage",
      "/budgets",
      "/projects/[id]/models",
      "/live"
    ],
    "steps": [
      {
        "title": "Open Usage and read the four summary cards",
        "body": "Open Usage in the sidebar under the Insights group (or visit /usage on your local panel, such as http://localhost:3100/usage). The page asks the API for its usage summary and shows four cards. Requests counts model and API calls in the period. Tokens in counts prompt and input tokens you send to a model, and Tokens out counts completion and output tokens the model writes back. Estimated cost adds up the cost reported by the API. Notice the small all pill beside the Refresh button: that is the active period, and the web page currently reports the all-time window rather than offering a date dropdown. Click Refresh any time to pull fresh numbers after running agents.",
        "image": "/guides/usage-metrics-and-tokens/step-1.webp",
        "imageAlt": "Usage page header with the all period pill, Refresh button and four summary cards.",
        "caption": "The Usage header shows the active period (all), a Refresh button and four headline totals.",
        "callouts": [
          "1: Estimated cost sums API-reported spend; treat it as an estimate that can lag provider billing.",
          "2: The all pill marks the reporting window and Refresh reloads the summary from the API."
        ],
        "expectedResult": "You should see the Usage heading, an all period pill, a Refresh button and the Requests, Tokens in, Tokens out and Estimated cost cards."
      },
      {
        "title": "Understand tokens in versus tokens out and cost estimates",
        "body": "Tokens are the chunks of text a model reads and writes: roughly speaking, input tokens are what you send (instructions, task briefs, tool output and conversation history) and output tokens are what the model generates back. Providers commonly charge more per token for output than for input, so a workflow with short prompts and long essays can cost more than one with short answers, even at the same total token count. Just above the By agent card, the page also prints Combined tokens (Tokens in plus Tokens out) and the Period. Remember the hint on the Estimated cost card and the note at the bottom of the page: cost is an estimate based on reported token counts and configured model pricing, local models often report zero cost, and your provider dashboard is the source of truth for billed totals.",
        "image": "/guides/usage-metrics-and-tokens/step-2.webp",
        "imageAlt": "The complete By agent breakdown card showing its subtitle and No agent usage recorded yet empty state.",
        "caption": "The By agent card lists per-agent requests, tokens, cost and Share once usage is reported.",
        "callouts": [
          "1: By agent shows which agents consumed the most requests, tokens and budget once usage is reported."
        ],
        "expectedResult": "You should see the complete By agent card with its No agent usage recorded yet empty state, below the Combined tokens line."
      },
      {
        "title": "Find heavy agents and models in the breakdown tables",
        "body": "The two breakdown tables answer different questions. By agent shows which agents burned through requests, Tokens in, Tokens out and Cost, so you can spot one runaway loop or an agent that keeps retrying a long task. By model groups usage by provider and model id (displayed as provider / model) so you can compare which models the fleet actually calls. When no usage has been reported yet, each card shows a dashed empty state such as No model usage recorded yet with the note that totals appear once agents or connected providers report token usage to the API. Once rows exist, both tables end with a Total row and a Share column showing each row's percentage with a small progress bar: when total cost is above zero it shows share of cost, and when total cost is zero (for example with free or local models) it falls back to share of requests. If a heavy workflow shows up here, check Live sessions in the sidebar Fleet group to watch its run events and token burn while it runs.",
        "image": "/guides/usage-metrics-and-tokens/step-3.webp",
        "imageAlt": "Complete By model card with header, subtitle and dashed No model usage recorded yet empty state.",
        "caption": "By model groups usage by provider and model id, showing an empty state until model usage is reported.",
        "callouts": [
          "1: By model groups usage by provider and model id; model rows appear below once usage is recorded."
        ],
        "expectedResult": "You should see the complete By model card with its By model header, subtitle and dashed 'No model usage recorded yet' empty state."
      },
      {
        "title": "Tighten model choice on expensive projects",
        "body": "Once By model shows an expensive or oversized model handling routine work, tighten the model default for that project instead of editing every agent by hand. Open the project (Projects in the sidebar, then pick the project), click Model policy in its header, and review the Model policy page (/projects/<id>/models). Project default model sets the default provider and Default model id for the project. Under Role overrides you can assign a stronger model only to roles that need deep reasoning (for example coordinator or reviewer) and a smaller, cheaper model to high-volume roles like worker, leaving other fields blank to inherit the project default. Click Save policy to store the change. New runs then follow the cheaper defaults, and you can confirm the effect by checking By model in Usage after the next batch of tasks.",
        "image": "/guides/usage-metrics-and-tokens/step-4.webp",
        "imageAlt": "Project Models policy page showing Save policy, Project default model fields and Role overrides.",
        "caption": "The project Model policy page sets a default model and per-role overrides for the whole project.",
        "callouts": [
          "1: Project default model is the fallback for roles without overrides; Save policy (top right) saves changes."
        ],
        "expectedResult": "You should see the Models page for your project with Default provider, Default model, Credential profile fields and a Save policy button."
      },
      {
        "title": "Turn usage insights into budget caps",
        "body": "Seeing a high Estimated cost after the fact is useful; stopping surprise spend before it happens is better. Click Budgets in the sidebar (Workspace group, /budgets) to open Budgets & spend caps. Click New budget to create a budget with a scope type (project or agent) and set a Daily USD limit, Monthly USD limit, Daily token limit or Monthly token limit. Budgets & spend caps tracks Today spend, Month spend, Projected month spend and Active / exceeded budgets, and shows a 14-day spend chart so you can compare today against the past two weeks. You can also choose an action on exceed, such as holding new work in review or pausing new claims and auto-dispatch according to the budget mode. Use Run budget check to evaluate caps immediately after creating or editing a policy.",
        "image": "/guides/usage-metrics-and-tokens/step-5.webp",
        "imageAlt": "Budgets and spend caps header with Run budget check, New budget and spend KPI cards.",
        "caption": "Budgets & spend caps turns token and USD usage into daily and monthly limits per project or agent.",
        "callouts": [
          "1: New budget in the header opens the form for daily or monthly USD and token limits."
        ],
        "expectedResult": "You should see the Budgets & spend caps heading, the Run budget check and New budget buttons, and the four spend summary cards."
      },
      {
        "title": "Query narrower time windows from the API",
        "body": "The Usage page always asks for the default period (all), so its all pill means all recorded usage. When you want a tighter window, such as the last day or the last week, call the same API endpoint with its period query parameter. GET http://localhost:4100/api/mc/usage/summary?period=7d returns a usage summary for the last 7 days. Accepted values are all, 24h, 7d, 30d and 90d; any other value returns a 400 error. You must pass a signed-in human user session bearer token in the Authorization header — agent tokens are not accepted by this endpoint. This is handy in a local script or cron check that saves weekly token and cost summaries to a file so you can trend growth over time even though the web cards only show all.",
        "image": "/guides/usage-metrics-and-tokens/step-6.webp",
        "imageAlt": "Terminal card showing a curl request to the usage summary API with period=7d.",
        "caption": "Use the period query parameter on /api/mc/usage/summary to pull 24h, 7d, 30d or 90d windows.",
        "callouts": [],
        "expectedResult": "You should get a JSON summary for the last 7 days containing requests, tokens_in, tokens_out, cost_usd, by_agent and by_model."
      }
    ],
    "faq": [
      {
        "q": "Why is Estimated cost zero even though agents ran tasks?",
        "a": "Local models often report zero cost, and cost is also zero when the connected provider or agent runtime does not report pricing. Check that token counts are non-zero and verify billed totals on your model provider dashboard, which can also update on a delay."
      },
      {
        "q": "Why does the page show an all pill instead of a date filter?",
        "a": "The Usage screen requests the summary without a period argument, so the API returns its default all window. The API itself supports period=24h, 7d, 30d and 90d on GET /api/mc/usage/summary for scripts and direct API calls with a user session token."
      },
      {
        "q": "What is the difference between tokens and an API access token?",
        "a": "On the Usage page, tokens are units of text processed by a language model (input and output tokens), which drive compute cost. Access tokens or bearer tokens are credentials used to sign in to the API; they are not measured on this page."
      },
      {
        "q": "Why is cost still zero in By model when token counts are non-zero?",
        "a": "Cost stays zero when the provider or local model runtime reports zero cost per token (or does not report pricing at all), even when token counts are non-zero — check your provider dashboard for real pricing. Separately, when total cost across rows is zero, the Share bar automatically switches from cost share to request share so you can still compare activity."
      }
    ],
    "relatedSlugs": [
      "budgets-and-spend-caps",
      "projects-model-policy",
      "models-settings-defaults",
      "provider-profiles-byok",
      "system-metrics-and-health"
    ]
  },
  {
    "slug": "system-metrics-and-health",
    "category": "Security & operations",
    "title": "Check System health and service metrics",
    "audience": "beginner",
    "summary": "Use the System page to check CPU load, API memory, disk and database size, fleet status and runtime health when the panel feels slow or agents stop responding.",
    "keywords": [
      "system health",
      "system metrics",
      "cpu load",
      "load average",
      "process memory",
      "disk usage",
      "database size",
      "sqlite",
      "fleet status",
      "runtime",
      "uptime",
      "panel slow",
      "api health",
      "health check",
      "offline agents",
      "metrics endpoint",
      "system page",
      "telemetry"
    ],
    "readingMinutes": 6,
    "prerequisites": [
      "You are signed in to the web panel with a human operator account (agent tokens cannot read system metrics)."
    ],
    "routesCovered": [
      "/system",
      "/agents",
      "/live"
    ],
    "steps": [
      {
        "title": "Open System, read CPU load and check process memory",
        "body": "Click System in the bottom System group of the sidebar (or visit /system on your local panel). The page reads GET /api/mc/system/metrics and refreshes automatically every 5 seconds while open. The Updated timestamp beside the Refresh button shows when metrics last arrived — check it first if values look stale. CPU load & cores compares host load averages to the number of cores: in the screenshot the 1m load is 9.67 against 18 cores, which is comfortable headroom (load well above core count means processes are queueing for CPU). Below the big number, 1 min, 5 min and 15 min load boxes show the trend: a 1m value below the 5m and 15m values means a spike is cooling off. Process memory shows peak resident memory (RSS) of the API process (102 MB here); watch it across several refreshes during heavy runs to spot steady, unbounded growth.",
        "image": "/guides/system-metrics-and-health/step-1.webp",
        "imageAlt": "System page header with Updated time, Refresh button, CPU load and Process memory cards.",
        "caption": "System refreshes every 5 seconds; compare CPU load with core count and watch Process memory trend.",
        "callouts": [
          "1: Updated shows the last refresh time and Refresh fetches metrics immediately on demand.",
          "2: CPU load & cores compares the 1-minute load average with the host core count (18 cores here)."
        ],
        "expectedResult": "You should see the System heading, a recent Updated time, the Refresh button and CPU load & cores and Process memory cards with values."
      },
      {
        "title": "Check Disk usage and Database before storage runs out",
        "body": "If uploads fail, database writes hang or the whole panel feels sticky, look at Disk usage. It measures the storage volume used by the Mission Control data directory, with a cyan bar plus exact used and free amounts (for example 841 GB used and 85.3 GB free of 926 GB, which is 90.8% full). When free space drops close to zero, SQLite cannot grow its database or write temporary files cleanly, and artifact uploads or backups can start failing. Free up old logs, unused files or other data on that volume rather than deleting Mission Control database files by hand. The Database card next to it shows the engine (Engine: sqlite in the screenshot), the current database file size (856 KB here) and a badge with the table count (46 tables). The top edge of the card view also shows the 1 min, 5 min and 15 min load boxes.",
        "image": "/guides/system-metrics-and-health/step-2.webp",
        "imageAlt": "Disk usage progress bar and Database size and table count card on the System page.",
        "caption": "Disk usage and Database cards help you spot a nearly full volume or rapid database growth.",
        "callouts": [
          "1: A Disk usage bar approaching 100% is a common cause of slow or failed database writes.",
          "2: Track the Database size figure over weeks to catch unexpected growth in task and message history."
        ],
        "expectedResult": "You should see the Disk usage bar with used and free byte totals and the Database card with engine, size and table count."
      },
      {
        "title": "Connect Fleet status and Runtime to operator issues",
        "body": "The lower two cards separate server problems from fleet workflow problems. Fleet status shows badges for online, stale and offline agents out of the total registered (here 0 online, 0 stale, 4 offline of 4 agents) and three counters: Open tasks, In progress and Approvals. If Open tasks and In progress are high while all agents are offline, agents are not doing work because their runtimes are disconnected — the host CPU is not the culprit. A high Approvals count (2 here) means work is waiting on a human decision, not a slow machine. Runtime on the right lists Python version (3.12.16), Platform (Darwin), API version (0.1.0) and Uptime (254s). A very small Uptime means the API process restarted recently; note Python, Platform and API version when reporting a bug.",
        "image": "/guides/system-metrics-and-health/step-3.webp",
        "imageAlt": "Fleet status badges and task counters alongside the Runtime Python, platform, API version and uptime card.",
        "caption": "Fleet status pairs agent liveness with open work, while Runtime reports server build and uptime.",
        "callouts": [
          "1: Fleet status shows online, stale and offline agents plus Open tasks, In progress and Approvals.",
          "2: Runtime lists Python, Platform, API version and Uptime so you can tell whether the API just restarted."
        ],
        "expectedResult": "You should see the Fleet status badges and three task counters on the left and Python, Platform, API version and Uptime values on the right."
      },
      {
        "title": "Follow up on offline or stale agents in the registry",
        "body": "System tells you that agents are stale or offline, but it does not reconnect them. Click Agents in the sidebar Fleet group to open the agent registry: agent cards show each worker's status and you can search by name or use the All statuses dropdown to isolate stale or offline workers. In the screenshot, cards carry a Never Connected pill — that means the agent record exists in the Mission Control registry, but the agent runtime has not sent its first authenticated heartbeat yet (it has no last-seen heartbeat timestamp). Check that the local agent process is running with its correct API URL and token. Once heartbeats arrive, the status pill changes and System Fleet status moves the agent from offline or stale into the online count after the next 5-second refresh.",
        "image": "/guides/system-metrics-and-health/step-4.webp",
        "imageAlt": "Agents registry page showing status filters and agent cards with Never Connected badges.",
        "caption": "When System reports offline or stale agents, the Agents registry shows per-agent status badges.",
        "callouts": [
          "1: Header actions let you click Refresh to reload the list or New agent to register another worker.",
          "2: The Agents registry lists every registered worker; use Search agents and All statuses below to filter."
        ],
        "expectedResult": "You should see the Agents heading, search and status filter controls and agent cards with their current connection status badges."
      },
      {
        "title": "Watch live agent sessions when the fleet is busy",
        "body": "When System shows agents online and In progress tasks running — and you suspect agent activity is loading the host or providers — open Live in the sidebar Fleet group (/live) to inspect Live sessions. Unlike System, which samples host metrics every 5 seconds, Live sessions streams run events and token burn in real time over SSE (its Live SSE pill and status line confirm the stream is connected and auto-refresh runs about every 6 seconds). From here you can watch which sessions are generating the most traffic, follow individual run events and steer an agent from its session card without losing context. Comparing high load averages on System with busy sessions on Live tells you quickly whether CPU and token burn belong to legitimate active runs.",
        "image": "/guides/system-metrics-and-health/step-5.webp",
        "imageAlt": "Live sessions page header with Live SSE pill, Agent roster and Connect agent buttons.",
        "caption": "Live sessions shows real-time run events and token burn when agents are actively working.",
        "callouts": [
          "1: Open Live sessions to watch run events and token burn in real time and match load spikes to active runs."
        ],
        "expectedResult": "You should see the Live sessions heading, a Live SSE status indicator and session cards or live status details."
      },
      {
        "title": "Query metrics from a terminal and handle permission limits",
        "body": "You can read the same numbers from a script with GET /api/mc/system/metrics. One important security rule: the API only serves these host metrics to a signed-in human user session. Agent bearer tokens are rejected with HTTP 403 (User principal required). In the browser, the System page handles that case cleanly with a card titled System metrics require a user session explaining that host and process telemetry is only available to signed-in human operators. If you see a red error banner saying Could not load system metrics instead, the API itself may be unreachable or restarting — try the Refresh button, then check that your local API process is running and listening on its configured port (http://localhost:4100 by default in local development).",
        "image": "/guides/system-metrics-and-health/step-6.webp",
        "imageAlt": "Terminal card with curl example for the system metrics endpoint and response field names.",
        "caption": "Fetch /api/mc/system/metrics with a human user bearer token for the same data shown on the page.",
        "callouts": [],
        "expectedResult": "You should receive a JSON object with load_average, cpu_count, process_rss_bytes, disk, database, fleet, runtime and uptime_seconds fields."
      }
    ],
    "faq": [
      {
        "q": "Why does my agent token get a 403 on /api/mc/system/metrics?",
        "a": "By design, host and process telemetry is restricted to human user sessions. The API checks that the authenticated principal is a user and returns 403 otherwise. Use a human session token in scripts and sign in with your operator account in the browser."
      },
      {
        "q": "Does System auto-refresh when I am on another browser tab?",
        "a": "System runs a 5-second timer while the page component is mounted. If you want to be certain you are looking at fresh values after switching back, check the Updated timestamp or click Refresh."
      },
      {
        "q": "The panel feels slow, but CPU load is low. What else should I check?",
        "a": "Check Disk usage for a nearly full data volume, Process memory for a large or climbing RSS footprint, and Fleet status for many Approvals waiting on humans or offline agents. If Fleet status shows approvals pending, the delay is a human decision queue rather than host load."
      },
      {
        "q": "Is Uptime the server host uptime or the API process uptime?",
        "a": "It is the API process uptime, measured from when the API server started. A value like 254s means the API process had been running for about 4 minutes at the moment metrics were collected."
      }
    ],
    "relatedSlugs": [
      "usage-metrics-and-tokens",
      "live-fleet-monitoring",
      "workers-and-agent-roster",
      "alert-rules-and-webhooks",
      "settings-hub-and-preferences"
    ]
  },
  {
    "slug": "artifacts-deliverables-browser",
    "category": "Projects & tasks",
    "title": "Find generated files in Artifacts",
    "audience": "beginner",
    "summary": "Locate deliverables uploaded by operators and agents in Artifacts, filter by project or task, preview text safely and download originals with SHA-256 verification.",
    "keywords": [
      "artifacts",
      "deliverables",
      "files",
      "generated files",
      "download",
      "preview",
      "upload artifact",
      "sha-256",
      "hash",
      "filename search",
      "project deliverables",
      "task deliverables",
      "output files",
      "markdown preview",
      "reports",
      "task association",
      "artifacts api",
      "8 MiB"
    ],
    "readingMinutes": 5,
    "prerequisites": [
      "You are signed in to the Mission Control web panel and at least one project exists."
    ],
    "routesCovered": [
      "/artifacts",
      "/tasks/[id]",
      "/projects"
    ],
    "steps": [
      {
        "title": "Open Artifacts and filter by project, task or filename",
        "body": "Click Artifacts in the Fleet group of the sidebar (or visit /artifacts on your local panel). The Deliverables header explains that the page lists files uploaded by operators and agents. Above the list you get three filter controls: Project (defaults to All projects), Task (defaults to All tasks, scoped to whichever project you picked) and Filename, a search box with a Search filename placeholder. Picking a new Project resets the Task filter so you never combine a task with the wrong project. The Filename box narrows the files already loaded in the list by case-insensitive filename match — it does not search inside file contents. When any filter is active, click Clear filters to reset all three. Use Refresh to fetch newly uploaded files from agents.",
        "image": "/guides/artifacts-deliverables-browser/step-1.webp",
        "imageAlt": "Artifacts page header with Refresh, Upload artifact and Project, Task and Filename filters.",
        "caption": "Filter by Project, Task or Filename above the deliverables list; Upload artifact adds a new file.",
        "callouts": [
          "1: The Project and Task dropdowns narrow deliverables to one mission or one piece of work.",
          "2: Upload artifact opens a form to upload a file up to 8 MiB into a project."
        ],
        "expectedResult": "You should see the Artifacts heading, Refresh and Upload artifact buttons and the Project, Task and Filename filter controls."
      },
      {
        "title": "Jump straight from a task using its Deliverables button",
        "body": "The fastest way to find what an agent produced for a specific task is not browsing all files — it is starting on the task itself. Open the task from the board or a project page and click Deliverables in its header (next to the task title and metadata). That button links to /artifacts?task_id=<task-id>. Artifacts reads both project_id and task_id from the URL: when you arrive with only task_id, it looks up that task and fills in its project in the Project dropdown automatically as well. Each artifact record belongs to exactly one required Project and optionally one Task. If an upload was made with no task link, its Task field in the detail pane reads No task association. Deleting an artifact never deletes the underlying task or project.",
        "image": "/guides/artifacts-deliverables-browser/step-2.webp",
        "imageAlt": "Task detail page showing the Deliverables button in the header and task workflow metadata.",
        "caption": "The Deliverables button on a task page opens Artifacts pre-filtered to that task.",
        "callouts": [
          "1: Deliverables opens /artifacts?task_id=<id>, jumping straight to files attached to this task."
        ],
        "expectedResult": "You should see the Deliverables button in the task header; clicking it opens Artifacts with that task selected in the Task filter."
      },
      {
        "title": "Read the deliverables list and preview pane",
        "body": "The workspace is split into a left Deliverables list and a right detail pane. The list header shows a count badge with the total number of matching records and a loaded byte total (0 and 0 B loaded in this screenshot because no files have been uploaded yet). Once files exist, each row shows its filename, size, relative upload time, a preview badge (text, markdown, json or none) and the project or project / task line it belongs to. Click a row to highlight it and load its details on the right. The right pane shows Size, SHA-256, Created, Uploaded by, Project and Task, plus Source preview for previewable text. The list loads up to 100 files at a time; if more exist, click Load more at the bottom. With no matching rows, use the Clear filters button inside the empty state.",
        "image": "/guides/artifacts-deliverables-browser/step-3.webp",
        "imageAlt": "Deliverables list panel showing an empty count and the Select an artifact detail pane.",
        "caption": "Left: the Deliverables list. Right: the detail and preview pane, prompting Select an artifact when empty.",
        "callouts": [
          "1: The Deliverables header shows the total record count and total bytes of files currently loaded.",
          "2: Select an artifact is the normal prompt until you click a file row on the left."
        ],
        "expectedResult": "You should see the Deliverables list panel on the left and a detail pane on the right showing either the selected file metadata or the Select an artifact prompt."
      },
      {
        "title": "Upload and list artifacts via the API",
        "body": "You can also upload from a terminal or script without the browser modal using the card commands. Set FMC_TOKEN to your session or agent token (upload needs tasks:write scope; listing needs tasks:read). The first command sends multipart POST http://localhost:4100/api/mc/artifacts with -F file=@release-notes.md (required, max 8 MiB, else 413) and -F project_id=$PROJECT_ID (required, else 422). -F task_id=$TASK_ID is optional: leave TASK_ID unset or omit the flag for No task association; a task outside that project returns 400. Upload success returns HTTP 201 with an ArtifactOut JSON object: id, filename, size_bytes, sha256 and preview_kind (text, markdown, json or none). Save id with export ARTIFACT_ID=<id> for step 5. uploaded_by_type is user or agent, matching Uploaded by type (user or agent, followed by a short id prefix) in the detail pane. The second command runs GET /api/mc/artifacts?project_id=$PROJECT_ID&limit=100 and returns {items, total}, with up to 100 ArtifactOut objects in items. The web Upload artifact modal uses the same 8 MiB limit and selects new uploads.",
        "image": "/guides/artifacts-deliverables-browser/step-4.webp",
        "imageAlt": "Terminal reference card with curl commands for multipart POST upload to /api/mc/artifacts and GET listing by project_id.",
        "caption": "Upload with multipart POST (tasks:write scope) and list project deliverables with GET (tasks:read scope).",
        "callouts": [],
        "expectedResult": "You should get a JSON artifact object with id, sha256 and preview_kind from the upload (HTTP 201), and an items array plus total from the list call."
      },
      {
        "title": "Preview text safely, download originals and verify hashes",
        "body": "In the detail pane, Source preview renders text, Markdown and JSON as plain text only — never executed — and warns Truncated preview — showing the first 64 KiB above 64 KiB; images and binary files show Preview not available for this file type. The terminal card runs the API equivalents (both endpoints need tasks:read scope and ARTIFACT_ID from step 4). GET .../preview returns JSON with artifact_id, preview_kind, text and truncated: text is the decoded preview (or null when preview_kind is none) and truncated is true when cut off at 64 KiB. GET .../content returns the original bytes with a Content-Disposition attachment header; -o release-notes.md saves them to that local file just like Download (edit the name after -o to rename). Run shasum -a 256 release-notes.md (sha256sum on Linux) and compare the hex digest with Copy hash in the detail pane (the stored sha256): an exact match proves the download is intact. Download in the pane saves under the original filename; Delete permanently removes file and metadata (human user session required), never the task or project.",
        "image": "/guides/artifacts-deliverables-browser/step-5.webp",
        "imageAlt": "Terminal reference card calling /preview and /content endpoints and hashing the downloaded file with shasum -a 256.",
        "caption": "/preview returns preview JSON with text and truncated; /content saves original bytes for shasum -a 256 verification.",
        "callouts": [],
        "expectedResult": "You should see preview JSON with text and truncated, download the original bytes to release-notes.md, and get a shasum -a 256 digest matching Copy hash."
      }
    ],
    "faq": [
      {
        "q": "Why can I see a PDF or image listed but not preview it?",
        "a": "By design, images, PDFs and binary deliverables are never rendered inline. Files of these types show a none preview badge and a Preview not available for this file type message; click Download to open them in a trusted viewer on your computer."
      },
      {
        "q": "Why is Artifacts showing No matching artifacts when I know files exist?",
        "a": "At least one Project, Task or Filename filter is narrowing the list (for example, arriving from a task Deliverables link pre-fills Task). Click Clear filters to reset all three and show deliverables across all projects again."
      },
      {
        "q": "Why can an agent upload an artifact but not delete one?",
        "a": "Listing, previewing, downloading and uploading accept either an agent token or a human user session, subject to scopes. Deleting an artifact (DELETE /api/mc/artifacts/<id>) requires a signed-in human user session token, so automation cannot permanently erase deliverables."
      },
      {
        "q": "Does downloading from Artifacts automatically verify the SHA-256 hash?",
        "a": "The panel stores and displays the SHA-256 digest recorded at upload time and gives you a Copy hash button so you can verify it yourself with shasum -a 256 or sha256sum. The browser Download button saves the file bytes directly."
      }
    ],
    "relatedSlugs": [
      "task-detail-page-and-comments",
      "project-detail-workspace",
      "global-search-power-tips",
      "reviews-completion-receipts",
      "git-workflows-pr-automation"
    ]
  },
  {
    "slug": "global-search-power-tips",
    "category": "Getting started",
    "title": "Find anything fast with Global search",
    "audience": "beginner",
    "summary": "Search projects, tasks, agents and messages from Global search, learn what fields match and where results lead, and pair it with the Command palette.",
    "keywords": [
      "global search",
      "search",
      "find tasks",
      "find agents",
      "find projects",
      "search messages",
      "command palette",
      "keyboard shortcut",
      "cmd k",
      "ctrl k",
      "search tips",
      "keyword search",
      "project slug",
      "agent role",
      "discovery",
      "find anything",
      "search api",
      "quick navigation"
    ],
    "readingMinutes": 6,
    "prerequisites": [
      "You are signed in to your Mission Control workspace."
    ],
    "routesCovered": [
      "/search",
      "/knowledge",
      "/retrieval",
      "/artifacts",
      "/messages",
      "/agents/[id]"
    ],
    "steps": [
      {
        "title": "Run your first search from Global search",
        "body": "Click Search in the sidebar Insights group (or visit /search on your local panel). The page heading is Global search and its subtitle promises to find projects, tasks, agents and coordination messages from one place, running only against this local workspace. Click into the big input box — it is focused for you automatically — and type a name, title or phrase. Press Enter on your keyboard or click the Search button to run it. The Search button stays disabled until you type something that is not just spaces, and the input accepts up to 120 characters. Each search calls GET /api/mc/search with your query and asks for up to 20 matches per result group.",
        "image": "/guides/global-search-power-tips/step-1.webp",
        "imageAlt": "Global search page with focused search input and the Search submit button.",
        "caption": "Global search lives in the sidebar Insights group; type a phrase and press Enter or click Search.",
        "callouts": [
          "1: Global search queries this workspace only — projects, tasks, agents and coordination messages.",
          "2: Press Enter or click Search to run the query; the button activates once you type non-space text."
        ],
        "expectedResult": "You should see the Global search heading, the search input with its placeholder text and an enabled Search button after typing."
      },
      {
        "title": "Know what matches — and what does not — in a query",
        "body": "Before your first query the page shows Search this workspace with suggestions to try an agent name, project slug, task title or a phrase from a handoff message. Matching is a case-insensitive substring search, not a fuzzy or boolean query language, so release and Release find the same titles. Type a short, distinctive piece of a title rather than a whole sentence. Each result group searches specific fields: Projects match name, slug or description; Tasks match title or description; Agents match name, role or description; and Messages match message body text. Literal percent (%) and underscore (_) characters are escaped by the API, so typing them searches for those characters instead of acting as wildcards. If nothing matches, you see No results for your phrase with a hint to try a shorter or more general phrase.",
        "image": "/guides/global-search-power-tips/step-2.webp",
        "imageAlt": "Search this workspace empty state listing suggested kinds of phrases to try.",
        "caption": "The pre-search panel suggests agent names, project slugs, task titles and handoff message phrases.",
        "callouts": [
          "1: Search this workspace is the starting prompt shown before any search has been run.",
          "2: Searches are case-insensitive substring matches against local workspace records only."
        ],
        "expectedResult": "You should see the Search this workspace message with its suggestions before searching, and grouped results or a No results message after searching."
      },
      {
        "title": "Jump straight to the right page from results",
        "body": "Results appear in cards labeled Projects, Tasks, Agents and Messages, each with a count badge and a summary line at the top reading how many results were found for your query. Sections only appear when they have matches, and within each section items are ordered newest-created first (up to 20 per section on the web page) rather than ranked by relevance. Clicking a result row takes you to a different place depending on its type: Projects open that project workspace (/projects/<id>). Tasks open their parent project page (/projects/<project-id>) — not the single task page — so use the Tasks card search field on that project page to spot the task and click its title. Messages linked to a project also open that project page; messages without a project open the main Chat page (/messages).",
        "image": "/guides/global-search-power-tips/step-3.webp",
        "imageAlt": "Project workspace page showing its Tasks list with status filters and the Project chat panel.",
        "caption": "A task result opens its parent project workspace, where the Tasks card and Project chat live.",
        "callouts": [
          "1: In the Tasks card below, use the status tabs or task search box to locate the task you searched for.",
          "2: Message results linked to a project land on this workspace's Project chat panel."
        ],
        "expectedResult": "You should land on the selected project workspace showing its project details, the Tasks list and the Project chat panel."
      },
      {
        "title": "Use Agent results to find people — or robots — by role",
        "body": "Agents results match an agent's name, role or description, so type a role word like researcher or reviewer to find workers when you do not remember their exact name. Clicking an agent result opens its detail page at /agents/<id> (shown here for Atlas Researcher). The header has an All agents back link, the agent name and description, Chat, Refresh, Edit and Delete buttons, and status and role badges (Never Connected and researcher here). The Profile & binding card lists Agent ID with a Copy button, Role, Model provider, Model ID, Created, Last seen, Token suffix and Scopes. Model provider and Model ID read Not bound on this agent because no default model is assigned yet; once bound, they show the configured provider and model. To start a chat instead of opening settings, the Command palette opens a thread at /messages?agent_id=<id>.",
        "image": "/guides/global-search-power-tips/step-4.webp",
        "imageAlt": "Agent detail page for Atlas Researcher with Profile & binding card, role and status badges, and action buttons.",
        "caption": "Agent results open the agent detail page (/agents/<id>), where Profile & binding shows role and model settings.",
        "callouts": [],
        "expectedResult": "You should reach the agent detail page (/agents/<id>) showing the agent name, status and role badges, and the Profile & binding card with Role, Model provider and Model ID (Not bound here until a model is assigned)."
      },
      {
        "title": "Pair Global search with the Command palette",
        "body": "For instant navigation without clicking Search, use the Command palette. Press Cmd+K on macOS or Ctrl+K on Windows and Linux (or click the Open command palette button in the top bar, which shows a ⌘K hint). Type in its Search pages, projects, tasks and agents field: filtering happens immediately in your browser, title-prefix matches rank above title substrings, and up to 30 items show. Use ArrowUp and ArrowDown to move the highlight (wrapping around the list), Enter to open the highlighted item and Escape to close. Unlike Global search, the palette includes static pages such as Board, Live and Approvals, jumps task items straight to the task detail URL (/tasks/<id>) and sends agent items to a chat thread (/messages?agent_id=<id>). The trade-off: it filters up to 200 tasks and your projects and agents by title or role, whereas Global search also searches descriptions and full message bodies.",
        "image": "/guides/global-search-power-tips/step-5.webp",
        "imageAlt": "Comparison card summarizing shortcuts, fields and destinations for Global search and Command palette.",
        "caption": "Keep Global search for deep text matches and the Command palette for quick jumps and new chats.",
        "callouts": [],
        "expectedResult": "You should be able to choose between Global search (for message body or description matches) and Cmd/Ctrl+K (for jumping straight to a task page, settings page or agent chat)."
      },
      {
        "title": "Use Knowledge, Hybrid search or Artifacts when searching content",
        "body": "Global search is a fast index of workspace records, not a full-text document search engine. It does not return Knowledge documents, Memory notes, uploaded artifact file contents or static settings pages. When you want documentation or reference notes, open Knowledge in the sidebar Fleet group (/knowledge): its Documents tab has an All projects filter, a document search box (Search titles and body…) and its own New document button, and selecting a document fills the detail pane on the right. The Relationship graph tab shows how docs, memories, projects and skills connect. For ranked semantic-plus-keyword retrieval across stored chunks, use Hybrid search (/retrieval); for generated files, open Artifacts and use its Filename filter. For scripts, GET http://localhost:4100/api/mc/search?q=release&limit=20 with a human user bearer token allows limit from 1 to 50 per group.",
        "image": "/guides/global-search-power-tips/step-6.webp",
        "imageAlt": "Knowledge page with New document header button, active Documents tab, document search box and Select a document panel.",
        "caption": "Knowledge pairs a document search box and project filter with tabs for Documents and Relationship graph.",
        "callouts": [],
        "expectedResult": "You should land on the Knowledge page with the Documents tab active, the document search box (Search titles and body…) and New document button visible below it, and the document detail panel beside the list."
      }
    ],
    "faq": [
      {
        "q": "Why does clicking a task in Global search open the project page instead of the task page?",
        "a": "Global search builds task result links to the parent project route (/projects/<project_id>). Once on that project page, find the task in the Tasks card using its search field or status tabs. If you want a one-step jump straight to /tasks/<id>, use the Command palette (Cmd/Ctrl+K) instead."
      },
      {
        "q": "Does Global search find text inside Knowledge articles or uploaded files?",
        "a": "No. Global search queries projects (name, slug, description), tasks (title, description), agents (name, role, description) and message bodies. Use the Knowledge page for knowledge documents, Hybrid search for semantic retrieval and the Artifacts Filename filter for deliverables."
      },
      {
        "q": "Why did I get only 20 task results when there are more matches?",
        "a": "The web page requests a limit of 20 items per result group, ordered newest first. Narrow your phrase to be more specific, or call /api/mc/search directly with a user session token and a limit between 1 and 50."
      },
      {
        "q": "Is Global search the same as semantic or AI search?",
        "a": "No, Global search is a case-insensitive substring match. Words have to appear literally in a matching field. For meaning-based or ranked chunk retrieval, use the Hybrid search page in the Fleet group."
      }
    ],
    "relatedSlugs": [
      "knowledge-docs-and-search",
      "hybrid-retrieval-ranked-search",
      "knowledge-graph-connections",
      "artifacts-deliverables-browser",
      "mission-control-overview-tour"
    ]
  },
  {
    "slug": "notifications-and-inbox",
    "category": "Team & chat",
    "title": "Stay on top of alerts in Notifications",
    "audience": "beginner",
    "summary": "Use Notifications to triage approval, offline-agent and stale-task alerts, understand why alerts clear themselves and link alerts to external delivery.",
    "keywords": [
      "notifications",
      "alerts",
      "inbox",
      "unread",
      "mark as read",
      "approvals",
      "agent offline",
      "never connected",
      "stale tasks",
      "critical warnings",
      "notifications badge",
      "alert rules",
      "notification channels",
      "webhooks",
      "attention items",
      "refresh alerts",
      "operator alerts"
    ],
    "readingMinutes": 6,
    "prerequisites": [
      "You can sign in to Mission Control with a human operator account."
    ],
    "routesCovered": [
      "/notifications",
      "/approvals",
      "/settings/alerts",
      "/reports"
    ],
    "steps": [
      {
        "title": "Open Notifications and read the summary counts",
        "body": "Click Notifications in the sidebar Insights group (the bell icon, /notifications). This page is an attention inbox: its subtitle explains that alerts are derived from current approvals, agent liveness and task activity, and that clearing the underlying work clears the alert. Below the header, three pills summarize the list: critical in red when you have critical alerts (neutral gray at 0), warning in amber when you have warnings, and total for the full count. The list orders critical alerts first, warnings second and anything else last, with the newest alerts first within each group. Click Refresh at the top right to check now, or leave the page open: it quietly re-checks every 30 seconds whenever the browser tab is visible.",
        "image": "/guides/notifications-and-inbox/step-1.webp",
        "imageAlt": "Notifications header with 0 critical, 6 warning and 6 total pills above the alert list.",
        "caption": "Summary pills count critical, warning and total alerts; Refresh checks for updates immediately.",
        "callouts": [
          "1: Use the critical and warning pills to gauge urgency before reading individual titles.",
          "2: The alert list puts critical severity first, followed by warnings and then other severities."
        ],
        "expectedResult": "You should see the Notifications heading, the three count pills (critical, warning, total) and either an ordered list of alerts or the all-clear empty state."
      },
      {
        "title": "Understand read versus unread — why there is no Mark as read button",
        "body": "If you come from email or chat inboxes, you might look for unread dots or a Mark all read button — Notifications does not have them, on purpose. The page explicitly says there is no hidden notification state: an alert exists only while the real condition behind it still exists. Clicking a row does not mark it read or dismiss it; it simply navigates you to the page where you can fix the problem. Once that work is done — for example an approval is approved or rejected — the alert disappears on the next automatic or manual refresh. When no alerts remain, the page shows a green check icon with Nothing needs attention, explaining that no pending approvals, offline agents with assigned work or stale in-progress tasks were found. Unread chat messages are tracked separately on Overview and in Chat.",
        "image": "/guides/notifications-and-inbox/step-2.webp",
        "imageAlt": "Two visible notification rows for a deployment approval and an agent that is never connected.",
        "caption": "Each alert row shows an icon, title, severity pill, plain-English detail and age plus kind.",
        "callouts": [
          "1: Approval alerts carry a warning badge and link straight to /approvals.",
          "2: Footer metadata like 53s ago · approval shows how long ago the item was created and its kind."
        ],
        "expectedResult": "You should see complete alert rows with a severity badge, title, body sentence and a footer line showing relative age and kind."
      },
      {
        "title": "Read agent liveness alerts and severity colors",
        "body": "Two kinds of alert icons help you scan fast. Critical-severity rows use a red-tinted warning triangle box, while non-critical rows use an icon for the alert kind: a shield for approvals, a robot for agent liveness or a clock for stale tasks. For agent_offline alerts, severity depends on the agent status: agents that are offline or disabled produce a critical alert, whereas agents that are stale or never connected produce a warning (amber). In this screenshot the agents are never connected — they were registered in the panel but their local runtimes have not checked in yet — and each row tells you how many open tasks are assigned to that agent. Note the small footer label agent offline is the general kind name used for all liveness alerts, even when the title says never connected.",
        "image": "/guides/notifications-and-inbox/step-3.webp",
        "imageAlt": "Notification rows for Forge Builder and Atlas Researcher being never connected with open task counts.",
        "caption": "Agent liveness alerts name the agent, its connection state and how many open tasks are assigned.",
        "callouts": [
          "1: Offline and disabled agents with open work raise critical alerts; stale and never-connected raise warnings.",
          "2: The body line tells you how many open tasks are blocked on each disconnected agent."
        ],
        "expectedResult": "You should see agent liveness rows with robot icons, warning or critical badges, open task counts and agent links when clicked."
      },
      {
        "title": "Clear alerts by resolving work at the destination",
        "body": "Clicking anywhere on an alert row opens its linked page, because every row is a link to the underlying record. Approval alerts go to /approvals (shown here): keep the Pending tab selected, open the request that matches the alert title (such as a pending deployment approval), and approve or reject it. Approvals also gives you Decision history to look back at past decisions. Once a decision is recorded, that approval is no longer pending, so its alert stops being generated. Agent liveness alerts open that agent's detail page (/agents/<id>), where you can reconnect its runtime or review its binding and assigned work. A third kind, task_stale, warns Task may be stale for tasks that have stayed in_progress without an update for 24 hours and links to the parent project page so you can update or reassign the task.",
        "image": "/guides/notifications-and-inbox/step-4.webp",
        "imageAlt": "Approvals page header with Decision history, Request approval and Pending, Approved, Rejected tabs.",
        "caption": "Approving or rejecting items in the Pending tab clears their corresponding approval alerts.",
        "callouts": [
          "1: On the left of this tab row, Pending shows how many approval decisions are waiting on a human.",
          "2: This action row holds Decision history, Refresh and Request approval above the status tabs."
        ],
        "expectedResult": "You should land on Approvals with Pending selected; after you decide on the item, its alert disappears from Notifications on the next refresh."
      },
      {
        "title": "Troubleshoot missing alerts and check via the API",
        "body": "Because alerts are derived from strict rules, some things you expect to see are intentionally not listed. An offline agent with zero open tasks does not generate an agent alert — the rule only flags agents that have open tasks assigned. Tasks only count as stale after 24 hours in in_progress status; tasks sitting in queued, review or blocked do not raise task_stale alerts. The API also caps its response at the 100 newest items overall, so a very large backlog of newer alerts can push older ones out of the returned list. The endpoint GET /api/mc/notifications requires a signed-in human user session token; agent tokens get a 401. When the API itself is down you will see an error alert banner on the page and it keeps showing the last loaded list.",
        "image": "/guides/notifications-and-inbox/step-5.webp",
        "imageAlt": "Terminal card with curl command for the notifications endpoint and item field list.",
        "caption": "The /api/mc/notifications endpoint returns the same derived items the page renders, up to 100.",
        "callouts": [],
        "expectedResult": "You should receive a JSON object with items (an array of alert objects containing kind, severity, title and href) and total."
      },
      {
        "title": "Go further with Alert rules and Notification channels",
        "body": "Notifications itself is in-panel only — it never sends an email, Slack or webhook message by itself, and there are no switches on this page to configure rules. When you want more control, two other pages do that job. Alert rules (/settings/alerts, in the sidebar System group) lets you define custom workspace conditions on allowlisted fields, click New alert rule to add one, and dry-run matches without sending anything, or use Run all enabled. Notification channels live on the Reports & Notification Channels page (/reports, in the Workspace group): it delivers operator alerts to Slack, Discord, ntfy and generic webhooks (plus Telegram when configured via the server environment variable FMC_TELEGRAM_BOT_TOKEN) with dry-run verification and SSRF URL checks, and also exports audit-ready operator handoff reports.",
        "image": "/guides/notifications-and-inbox/step-6.webp",
        "imageAlt": "Alert rules settings page with Run all enabled, New alert rule and Configured rules empty state.",
        "caption": "Custom Alert rules and external Notification channels extend the built-in Notifications inbox.",
        "callouts": [
          "1: Use New alert rule to define custom conditions on allowlisted workspace fields.",
          "2: Configured rules starts at zero — custom rules are separate from the built-in alerts on Notifications."
        ],
        "expectedResult": "You should see the Alert rules page with New alert rule, Run all enabled and your configured rules list (or its empty state)."
      }
    ],
    "faq": [
      {
        "q": "How do I mark notifications as read so the count goes down?",
        "a": "You do not mark them read — you clear the underlying work. Resolve or reject pending approvals, get offline agents back online (or unassign their open tasks), and update stale in-progress tasks. The alerts then disappear on refresh because no read/unread state is stored."
      },
      {
        "q": "Why is an offline agent not showing up in Notifications?",
        "a": "Agent liveness alerts are only created for agents that have open tasks assigned to them. An offline or never-connected agent with zero open tasks does not block any work, so it produces no notification."
      },
      {
        "q": "Will I get a Slack or webhook message from the Notifications page?",
        "a": "Not from /notifications itself — it is an in-panel derived list. For external delivery, configure Notification channels on the Reports & Notification Channels page (/reports) for Slack, Discord, ntfy, webhooks or Telegram, and custom Alert rules under /settings/alerts."
      },
      {
        "q": "Why do I sometimes see an approval alert disappear on its own?",
        "a": "Alerts reflect live state. If another admin decided on the approval, it expired, or it was cancelled, it is no longer pending and drops out of the derived list on the next 30-second background refresh or manual Refresh click."
      }
    ],
    "relatedSlugs": [
      "alert-rules-and-webhooks",
      "reports-and-delivery-channels",
      "approvals-human-in-the-loop",
      "operator-chat-messages",
      "standup-daily-digest"
    ]
  },
  {
    "slug": "alert-rules-and-webhooks",
    "category": "Security & operations",
    "title": "Create Alert rules with safe dry-run previews",
    "audience": "beginner",
    "summary": "Set up workspace alert rules in Mission Control, test conditions with non-sending dry-run previews, configure outbound webhooks safely, and audit real deliveries in the delivery log.",
    "keywords": [
      "alert rules",
      "webhooks",
      "dry run",
      "dry-run preview",
      "notifications",
      "cooldown",
      "delivery log",
      "offline agents",
      "stuck tasks",
      "budget alerts",
      "test webhook",
      "run all enabled",
      "settings alerts",
      "operator alerts",
      "log only"
    ],
    "readingMinutes": 6,
    "prerequisites": [
      "A self-hosted Mission Control instance running and reachable in your browser",
      "An admin account to create, enable or test rules (member accounts can view and dry-run only)"
    ],
    "routesCovered": [
      "/settings/alerts"
    ],
    "steps": [
      {
        "title": "Open Alert rules in Settings",
        "body": "In the left sidebar, find the System group and click Alert rules (or open /settings/alerts directly). The page header explains the core safety model: alert rules check workspace conditions on allowlisted fields, and Dry-run explains matches without sending anything. Admins see two header buttons: Run all enabled and New alert rule. Members with non-admin roles do not see those buttons and instead see a read-only notice — they can still inspect rules, run non-sending dry-run previews and read the delivery log. Below the header, Configured rules lists your rules (0 on a fresh install) and the Delivery log card tracks real outcomes.",
        "image": "/guides/alert-rules-and-webhooks/step-1.webp",
        "imageAlt": "Alert rules header on /settings/alerts showing Run all enabled, New alert rule and empty rules list",
        "caption": "Alert rules lives under Settings -> Alert rules in the System navigation group.",
        "callouts": [],
        "expectedResult": "You should see the Alert rules heading, the Run all enabled and New alert rule buttons (as admin), and the empty Configured rules and Delivery log sections."
      },
      {
        "title": "Build a rule on allowlisted conditions",
        "body": "Click New alert rule to open the form modal. Give it a Rule name (1-200 characters), then choose a Condition from the allowlisted catalog: Offline agents, Stale agents, Pending directives, Oldest pending directive wait, Stuck in-progress tasks, Pending approvals, Oldest pending approval wait, or Unassigned queued tasks. Pick an Operator (Greater than (>), >=, <, <= or Equal to (=)) and a numeric Threshold — choosing a condition pre-fills sensible defaults. Set Cooldown (minutes) between 0 and 10080 (default 60; 0 means fire on every match) and optionally scope to one Target agent. Leave Enabled checked so it joins scheduled/manual sweeps. Saving the form never sends an alert by itself; click Create rule to save.",
        "image": "/guides/alert-rules-and-webhooks/step-2.webp",
        "imageAlt": "Reference card listing the New alert rule modal fields, 8 allowlisted conditions and defaults",
        "caption": "All 8 built-in condition options, operators and cooldown limits from the rule form.",
        "callouts": [],
        "expectedResult": "You should see the New alert rule modal with Rule name, Condition, Operator, Threshold, Cooldown (minutes), Target agent, Webhook URL and Enabled fields."
      },
      {
        "title": "Preview matches safely with Dry-run",
        "body": "Before trusting a rule, click Dry-run this configuration inside the modal, or Dry-run on an already saved rule card. The Dry-run preview box checks current workspace data and shows Would fire or No match next to the promise Dry-run only — nothing was sent. Read the Observed, Threshold and Operator boxes to see the exact numbers behind the decision, plus a plain-language explanation line. If items matched, Mission Control lists up to 25 of them with labels and details (and notes how many more matched). If nothing matches, it says so explicitly. Use the × button to dismiss the preview on a saved rule card; dry-runs never write entries to the Delivery log.",
        "image": "/guides/alert-rules-and-webhooks/step-3.webp",
        "imageAlt": "A rule card for unassigned queued tasks showing an open Dry-run preview panel with Would fire badge and Observed, Threshold and Operator boxes",
        "caption": "A real rule card with its non-sending dry-run preview open below the action buttons.",
        "callouts": [],
        "expectedResult": "You should see a Dry-run preview panel with Would fire or No match, the text Dry-run only — nothing was sent, and the Observed, Threshold and Operator values."
      },
      {
        "title": "Add an outbound webhook URL safely",
        "body": "By default a rule with an empty Webhook URL is Log only: matches are written to the Delivery log and emitted over server-sent events without any outbound HTTP POST. To push alerts to another system, enter a Webhook URL in the rule form. URLs must use http:// or https:// and cannot contain embedded username:password credentials or #fragments; cloud metadata hosts and 169.254.* link-local addresses are rejected. Local and LAN endpoints such as a local n8n listener on localhost are allowed. Once the rule is saved, admins also get a Test webhook button on its card — unlike Dry-run, this sends a real test POST and reports the HTTP status in a banner at the top of the page.",
        "image": "/guides/alert-rules-and-webhooks/step-4.webp",
        "imageAlt": "Reference card summarizing webhook URL validation rules, log-only mode and Test webhook results",
        "caption": "Webhook URLs are validated against SSRF risks and cloud metadata endpoints before saving.",
        "callouts": [],
        "expectedResult": "You should see Log only badges on rules without a URL, Webhook badges on rules with one, and a Test webhook button on webhook-enabled rules (admins)."
      },
      {
        "title": "Enable, run and test rules deliberately",
        "body": "A rule only fires during real evaluations when its Enabled switch on the card (or Enabled checkbox in the form) is turned on. To evaluate on demand, admins can click Run all enabled at the top of the page to evaluate every enabled rule, or Run now on a single rule card. Both run real delivery or logging — only Dry-run is non-sending. After a bulk run, a summary banner reports how many rules were evaluated, fired, delivered/logged, failed and suppressed by cooldown. If you prefer automating checks, the same actions map to simple bearer-authenticated POST endpoints on the API. When a rule has many items, use Show enabled only above the list to filter the cards.",
        "image": "/guides/alert-rules-and-webhooks/step-5.webp",
        "imageAlt": "Terminal card with curl commands for evaluate, single-rule run, test-webhook and delivery listing endpoints",
        "caption": "Equivalent API calls for Run all enabled, Run now and Test webhook using an admin token.",
        "callouts": [],
        "expectedResult": "You should see a summary banner after clicking Run all enabled, starting with Evaluated and listing fired, delivered/logged, failed and suppressed counts."
      },
      {
        "title": "Audit outcomes in the Delivery log",
        "body": "Scroll down to the Delivery log card to verify what actually happened. It records webhook sends, log-only alerts, failures and cooldown suppressions — and never records dry-run previews. Use the rule filter dropdown (default All rules) to narrow entries to one rule, and click Refresh log to load the latest rows. Each entry shows a colored status badge such as Sent, Logged, Suppressed (cooldown) or Failed, the rule name, the matched item count, the relative time, and the HTTP status code when a webhook was called. Expand your view with Previous and Next if you have more than 50 entries; use those patterns to tune cooldowns so noisy rules do not spam your webhook receiver.",
        "image": "/guides/alert-rules-and-webhooks/step-6.webp",
        "imageAlt": "Delivery log card with All rules filter, Refresh log button, Suppressed (cooldown) and Sent HTTP 200 entries",
        "caption": "Real delivery log entries showing a cooldown suppression and a successful HTTP 200 send.",
        "callouts": [],
        "expectedResult": "You should see the Delivery log card with the All rules filter and Refresh log button; once rules fire, entries appear with status badges and matched counts."
      }
    ],
    "faq": [
      {
        "q": "Does a dry-run trigger a webhook or write a delivery log entry?",
        "a": "No. Dry-run evaluates the condition against current workspace data and returns a preview panel marked Dry-run only — nothing was sent. It never delivers a webhook and never writes an entry to the Delivery log."
      },
      {
        "q": "What happens if I leave Webhook URL empty?",
        "a": "The rule runs in Log only mode: when it fires during a real evaluation, Mission Control records the alert internally and emits an SSE event instead of making an HTTP webhook request."
      },
      {
        "q": "Can a non-admin member create or test alert rules?",
        "a": "Members can view all rules, run non-sending dry-run previews and read the delivery log, but only admins can create, edit, enable, delete or run rules for real or click Test webhook."
      },
      {
        "q": "Why did my rule match on Run all enabled but not send a second webhook?",
        "a": "Check Cooldown (minutes). When a rule has already triggered within its cooldown window, new matches are suppressed and logged with the Suppressed (cooldown) badge until the cooldown expires."
      }
    ],
    "relatedSlugs": [
      "notifications-and-inbox",
      "budgets-and-spend-caps",
      "schedules-cron-and-intervals",
      "approvals-human-in-the-loop"
    ]
  },
  {
    "slug": "reports-and-delivery-channels",
    "category": "Team & chat",
    "title": "Configure Reports and notification channels",
    "audience": "beginner",
    "summary": "Connect Slack, Discord, ntfy, Telegram or webhook delivery channels on /reports, test them with dry runs, send operator alerts, and export on-demand handoff reports.",
    "keywords": [
      "reports",
      "notification channels",
      "slack",
      "discord",
      "ntfy",
      "telegram",
      "webhook",
      "operator report",
      "handoff report",
      "dry-run test",
      "send test",
      "download csv",
      "download json",
      "export html",
      "operator alert",
      "FMC_TELEGRAM_BOT_TOKEN"
    ],
    "readingMinutes": 6,
    "prerequisites": [
      "A running Mission Control instance with access to /reports",
      "A chat webhook URL from your team chat app, or a server admin who can set environment variables for Telegram"
    ],
    "routesCovered": [
      "/reports"
    ],
    "steps": [
      {
        "title": "Open Reports & Notification Channels",
        "body": "In the left sidebar, expand or look under the Workspace group and click Reports (you can also open /reports directly). The page is titled Reports & Notification Channels and splits into two big pieces: Notification channels at the top, which push operator and budget alerts out to chat apps and webhooks, and Operator report further down, which builds a handoff summary of real cost, token, task, approval and audit activity. The intro explains three built-in protections: endpoint URLs go through server-side SSRF validation, channels support dry-run tests before any live delivery, and webhook URLs and bot tokens are never echoed back to the browser.",
        "image": "/guides/reports-and-delivery-channels/step-1.webp",
        "imageAlt": "Reports & Notification Channels page header and Notification channels introduction card",
        "caption": "Reports is in the Workspace navigation group and combines channels with handoff reports.",
        "callouts": [],
        "expectedResult": "You should see the Reports & Notification Channels heading and the Notification channels card describing Slack, Discord, ntfy, webhooks and Telegram."
      },
      {
        "title": "Add a notification channel",
        "body": "Click New channel in the Notification channels header to jump straight to the Add notification channel form. Enter a Channel name (for example, Budget alerts — Slack) and pick a Channel kind: Slack, Discord, ntfy, Webhook or Telegram. For everything except Telegram, paste a Webhook URL that uses https (plain http is allowed on localhost); it is stored server-side only. For Telegram, the URL field is replaced by a Telegram chat ID box, and the bot token is read from server environment variable FMC_TELEGRAM_BOT_TOKEN — never typed into the browser. Below the fields visible in this crop you will also find Project scope (All projects or one project), Subscribe to events checkboxes (All events, Budget exceeded, Operator test, Task failed, Task review needed — pick at least one), and the Add channel submit button.",
        "image": "/guides/reports-and-delivery-channels/step-2.webp",
        "imageAlt": "Add notification channel form showing Channel name, Channel kind Slack and Webhook URL fields",
        "caption": "The inline Add notification channel form; project scope and event checkboxes sit just below.",
        "callouts": [],
        "expectedResult": "You should see the Add notification channel form with Channel name, Channel kind and either Webhook URL or Telegram chat ID, and saving with Add channel adds a channel card above."
      },
      {
        "title": "Test channels and verify secret masking",
        "body": "Once saved, each channel appears as its own card showing its kind badge (Slack, Webhook and so on), Enabled or Disabled state, subscribed event tags, and a masked endpoint such as https://hooks.slack.com/*** — full secret webhook paths are never sent back to the browser. Click Dry-run test to preview a message without sending anything; results appear in the status box above the cards and start with Dry run (for example, Dry run — would deliver via slack), or explain when server delivery prerequisites are missing. Click Send test only when you want a real delivery check, and use Disable/Enable to pause or resume a channel or the trash icon to delete it. If Telegram live sends are not configured on the server, a blue info banner reminds you to set FMC_TELEGRAM_BOT_TOKEN — Telegram channels can still be saved and dry-run previewed meanwhile.",
        "image": "/guides/reports-and-delivery-channels/step-3.webp",
        "imageAlt": "Two notification channel cards with masked endpoints, event tags and Disable, Dry-run test, Send test buttons",
        "caption": "Saved channels only display masked endpoint hosts; test with Dry-run test before Send test.",
        "callouts": [],
        "expectedResult": "You should see channel cards with masked endpoints and the status message box above reporting your Dry-run test or Send test result without exposing secrets."
      },
      {
        "title": "Preview and send a custom operator alert",
        "body": "Below the channel form, the Send an operator alert panel lets you broadcast an ad-hoc message to every enabled channel subscribed to a chosen event. Pick an Event from Operator alert, Budget exceeded, Task failed or Task review needed, add a Title and a Message body (up to 4,000 characters; helpful defaults are used if you leave Title or Message body blank). Click Preview matches first: it runs a dry run and prints a result like Preview — 2 matching enabled channels. No notifications were sent. Only when that count looks right should you click Send to matching, which delivers live and reports Delivered to X of Y matching channels (plus per-channel issue notes if any channel fails). The API equivalents use POST /api/mc/notifications/emit with dry_run set to true or false.",
        "image": "/guides/reports-and-delivery-channels/step-4.webp",
        "imageAlt": "Reference card with curl commands for POST /api/mc/notifications/emit with dry_run true and false and result text",
        "caption": "Preview matches never delivers messages; Send to matching delivers to matching enabled channels.",
        "callouts": [],
        "expectedResult": "You should see a Preview — ... No notifications were sent. message after Preview matches, and a Delivered to ... summary only after Send to matching."
      },
      {
        "title": "Generate the Operator report on demand",
        "body": "Scroll past the notification channels section to the Operator report card. Reports here are generated on demand from real activity whenever you change the filters or click Refresh — there is no built-in cron schedule field on this card, so use an external cron job against the export API if you want periodic scheduled copies. Choose a Period (Last 24 hours, Last 7 days, Last 30 days or Last 90 days; default is 7 days) and an optional Project. The preview shows a generation timestamp, six summary cards (Cost (USD), Tokens (in + out), Tasks done / created, Open reviews, Failed tasks, Approvals pending), and detail sections for Cost by project, Completion receipts (with task summaries and completion times), Recent approvals and Audit highlights, plus online vs total agent counts.",
        "image": "/guides/reports-and-delivery-channels/step-5.webp",
        "imageAlt": "Reference card describing Operator report periods, filters and returned summary and table sections",
        "caption": "Operator reports build live from Mission Control data for the selected period and project.",
        "callouts": [],
        "expectedResult": "You should see the Operator report card populate with a report period heading, summary metric cards and the Cost by project, Completion receipts, Recent approvals and Audit highlights sections."
      },
      {
        "title": "Download or print a handoff report",
        "body": "With your Period and Project chosen, use the export buttons in the Operator report toolbar. Download JSON saves a structured JSON file (normally named operator-report-YYYYMMDD.json from the server's Content-Disposition header, with operator-report-7d.json used as a fallback if that header is unavailable), Download CSV saves a spreadsheet-friendly CSV with formula-injection protection, and Download HTML saves a clean standalone HTML document (HTML-escaped with zero script tags). Click Print / Save PDF to open your browser's print dialog for a paper or PDF copy, or Refresh to rebuild the numbers first. Every export uses the same days and project_id filters shown on screen and requires you to be signed in; if your session expired, sign in again before downloading.",
        "image": "/guides/reports-and-delivery-channels/step-6.webp",
        "imageAlt": "Terminal card showing curl export commands for JSON, CSV and HTML operator report formats",
        "caption": "Exports are available as JSON, CSV and HTML downloads plus Print / Save PDF from the browser.",
        "callouts": [],
        "expectedResult": "You should see your browser download a file named operator-report-YYYYMMDD.json, .csv or .html (falling back to operator-report-<days>d.<format> if the filename header is unavailable, or opening the print dialog when using Print / Save PDF)."
      }
    ],
    "faq": [
      {
        "q": "Can I enter a Telegram bot token in the browser?",
        "a": "No. For security, Telegram bot tokens are never entered or stored through the browser form. An admin must set FMC_TELEGRAM_BOT_TOKEN in the server environment; until then you can still save Telegram channels and run dry-run previews."
      },
      {
        "q": "What is the difference between Dry-run test and Send test on a channel card?",
        "a": "Dry-run test renders a preview of what the channel would receive without making an outbound delivery. Send test performs a real live delivery to that endpoint and records the result status."
      },
      {
        "q": "Can /reports schedule automatic recurring report deliveries?",
        "a": "The Operator report card generates reports on demand for a chosen Period and Project rather than on an internal schedule. For recurring exports, schedule a script or cron job to call /api/mc/reports/operator/export on the interval you want."
      },
      {
        "q": "Will the page show my full Slack or Discord webhook URL after saving?",
        "a": "No. After saving, the API returns only a masked URL showing the host (such as https://hooks.slack.com/***). Full webhook URLs and tokens are never echoed back to the browser, including in test result messages."
      }
    ],
    "relatedSlugs": [
      "alert-rules-and-webhooks",
      "budgets-and-spend-caps",
      "approvals-human-in-the-loop",
      "standup-daily-digest"
    ]
  },
  {
    "slug": "sandboxed-git-page",
    "category": "Automation & pipelines",
    "title": "Inspect sandboxed Git worktrees and commits",
    "audience": "beginner",
    "summary": "Bind repositories on /git, read agent-reported branch and working-tree status safely, and use opt-in sandboxed worktrees on /git-workflows without giving agents uncontrolled host access.",
    "keywords": [
      "git",
      "worktrees",
      "sandbox",
      "branch",
      "commit sha",
      "working tree",
      "dirty",
      "clean",
      "repository binding",
      "git workflows",
      "mc-worktrees",
      "draft pr",
      "human review",
      "FMC_REPORT_GIT",
      "FMC_GIT_WORKFLOW_ENABLED",
      "sandboxed git"
    ],
    "readingMinutes": 7,
    "prerequisites": [
      "Access to Mission Control (an admin account is needed to connect repository bindings)",
      "Basic familiarity with git branches, commits and working directories"
    ],
    "routesCovered": [
      "/git",
      "/git-workflows"
    ],
    "steps": [
      {
        "title": "Open the Git bindings page",
        "body": "In the left sidebar, look under the Insights group and click Git (or open /git directly). The page is titled Git with the subtitle Project repository bindings and the branch, commit and working-tree state reported by agents. Every project in your workspace gets its own card with two badges: a binding badge (Configured or Not configured) on the left and a reporting status badge (such as Not configured, Reporting, Stale or Configured) on the right. Use the Refresh button at the top right to reload the latest reported state at any time. On a fresh install, cards say Not configured and explain that agents reporting git state for that project receive 404 until a binding is configured.",
        "image": "/guides/sandboxed-git-page/step-1.webp",
        "imageAlt": "Git page header with Refresh button and unconfigured project repository cards",
        "caption": "The Git page under Insights lists a repository binding card for each project.",
        "callouts": [],
        "expectedResult": "You should see the Git heading, the Refresh button, and one card per project showing Not configured until a repository is bound."
      },
      {
        "title": "Connect a repository binding (admins)",
        "body": "Admins click Connect repository on an unbound card (or Edit binding on an already configured one) to open the binding modal. Enter the Repository URL — HTTPS, HTTP on localhost/LAN, or SSH like git@host:owner/repo.git are accepted, while ftp:// or file:// schemes, spaces and embedded passwords or tokens are rejected. Never paste an access token into the URL; the form shows a warning reminding you to enter the URL only. Repository name fills itself in from the URL basename unless you override it, and Default branch defaults to main. Click Save binding to save or Cancel to close. On configured cards, Edit binding updates these values and Remove binding unbinds the project (agents get 404 on git reports again, but no code on disk is deleted). Non-admin users see read-only cards with a note that an admin manages bindings.",
        "image": "/guides/sandboxed-git-page/step-2.webp",
        "imageAlt": "Git project card for Website Launch 2027 with Not configured badges and a Connect repository button",
        "caption": "Click Connect repository to open the modal with Repository URL, name and default branch fields.",
        "callouts": [],
        "expectedResult": "You should see the Connect repository — <project> modal with Repository URL, Repository name and Default branch fields plus Cancel and Save binding buttons."
      },
      {
        "title": "Understand how branch and working-tree data arrives",
        "body": "Once a binding is saved and agents report state, a configured card shows Reported branch, Commit (shortened to 8 characters, with the full SHA in the hover tooltip), Last commit subject, a Working tree badge (Clean when clean, Dirty when modified or untracked files exist, Unknown when not reported) and Last reported time. Crucially, Mission Control's server never reaches into an agent's machine to run git. Reporting is opt-in on each agent runtime: set FMC_REPORT_GIT=true and optionally FMC_GIT_REPO_PATH (defaults to the agent's working directory). The agent runs read-only git rev-parse, git status and git ls-files commands with a 5-second timeout roughly every 60 seconds and posts the result with its own scoped token to /api/mc/git/report. Errors or missing bindings are logged quietly and never interrupt the agent's task loop.",
        "image": "/guides/sandboxed-git-page/step-3.webp",
        "imageAlt": "Terminal card explaining FMC_REPORT_GIT, FMC_GIT_REPO_PATH and the read-only git commands agents run",
        "caption": "Agent git reporting is opt-in, read-only and isolated from the server host filesystem.",
        "callouts": [],
        "expectedResult": "You should see configured Git cards populate Reported branch, an 8-character Commit SHA, Last commit subject, a Clean or Dirty Working tree badge and a status badge such as Reporting."
      },
      {
        "title": "Separate reporting from sandboxed worktree execution",
        "body": "The /git page only stores repository bindings and displays state agents report — it does not execute code or hand agents host shell access. When you want Mission Control to run coding tasks inside isolated git worktrees on the server, use the separate Git workflows page (/git-workflows, labeled Git workflows in the Workspace navigation group). That feature is disabled by default and returns 403 to management requests until the server environment sets FMC_GIT_WORKFLOW_ENABLED=true and FMC_GIT_WORKSPACE_ROOT to a server folder containing your repositories. The Server security model panel summarizes the guardrails: isolated worktrees under .mc-worktrees with task branches only, server-only tokens never passed to child CLIs or git command arguments, and push off by default with draft PRs only and a mandatory human review gate.",
        "image": "/guides/sandboxed-git-page/step-4.webp",
        "imageAlt": "Server security model panel on Sandboxed Issue to PR to CI page showing Enabled badge, security rules and status line",
        "caption": "Server security model panel on /git-workflows (badge shows Enabled once server env vars are set).",
        "callouts": [],
        "expectedResult": "You should see the Sandboxed Issue → PR → CI page at /git-workflows with the Server security model panel; without server opt-in variables its badge reads Disabled."
      },
      {
        "title": "Prepare an isolated worktree for a task",
        "body": "In the Prepare isolated worktree panel on /git-workflows, choose a Task from the dropdown and enter a Repository name that matches a repository folder directly under the server's FMC_GIT_WORKSPACE_ROOT directory. Browser input never supplies an absolute filesystem path: names containing slashes or .. and symlinks pointing outside the workspace root are rejected. Optionally enter a GitHub owner/repo such as your-org/your-repo if you plan to open a draft PR later. Click Prepare to create an isolated git worktree at .mc-worktrees/<task-id-prefix> on a dedicated branch named mc/task-<task-id-prefix>. Preparing is idempotent per task, so clicking it again returns the existing worktree instead of duplicating it, and the internal worktree_path is never exposed in API responses. Agent tokens receive 403 on these management endpoints — only human operators can prepare or run them.",
        "image": "/guides/sandboxed-git-page/step-5.webp",
        "imageAlt": "Prepare isolated worktree panel with Task, Repository name and GitHub owner/repo fields and Prepare button",
        "caption": "Prepare creates a branch mc/task-... inside .mc-worktrees under the configured workspace root.",
        "callouts": [],
        "expectedResult": "You should see the Task, Repository name and GitHub owner/repo (optional) fields and a Prepare button; preparing creates a card with branch pill mc/task-... and status Prepared."
      },
      {
        "title": "Run coding CLIs safely and keep a human review gate",
        "body": "Each prepared item card on /git-workflows shows the task branch, repository name, status (such as Prepared or In Review) and a CI badge (CI: not_configured when no GitHub checks are connected). Choose a coding CLI (claude, codex or hermes) and click Run: the process executes inside the isolated worktree with shell=False, a timeout (default 600 seconds, allowed 1 to 1800), and a stripped child environment that excludes FMC_* variables and model or GitHub tokens. After it exits, the server commits any changes only on the task branch (never main), redacts token-like strings from saved CLI output (expandable under CLI output (redacted)), moves the task into review and sets the item to In Review on a clean exit (or error if the CLI fails or times out). Refresh CI checks GitHub check runs without changing the human task status. Draft PR stays disabled unless push is explicitly enabled on the server with server-only tokens (as in this screenshot, where push is off), and it only ever opens draft PRs — never auto-merges. Delete cleans up the worktree folder.",
        "image": "/guides/sandboxed-git-page/step-6.webp",
        "imageAlt": "Two git worktree item cards with mc/task branches, Prepared and In Review badges, CLI tool inputs and Run, Draft PR, Refresh CI and Delete buttons",
        "caption": "Worktree items run CLIs in isolation and stop at human review; Draft PR is off when push is disabled.",
        "callouts": [],
        "expectedResult": "You should see worktree cards listing mc/task-... branches, CLI output disclosures, Run, Draft PR (enabled only when push and tokens are configured), Refresh CI and Delete buttons."
      }
    ],
    "faq": [
      {
        "q": "Does connecting a repository on /git give agents shell access to the server host?",
        "a": "No. /git only stores the repository URL and branch metadata per project and displays branch, commit and dirty state that agents report voluntarily. It never runs git on arbitrary agent machines or grants shell access."
      },
      {
        "q": "Why does an agent get 404 when reporting git state?",
        "a": "A project receives 404 on git reports when its repository binding has not been configured on /git. An admin can click Connect repository and Save binding to fix it; the agent simply logs the 404 and keeps running."
      },
      {
        "q": "Why are Draft PR buttons dimmed or disabled on /git-workflows?",
        "a": "Push is off by default. Draft PR requires both FMC_GIT_PUSH_ENABLED=true and a server-side GitHub token (GITHUB_TOKEN or GH_TOKEN), plus a GitHub owner/repo saved on the item and an item that has finished a CLI run and is in review (or a later PR/CI status) with a head commit — a freshly Prepared item that has not run a CLI yet cannot open one. Even when enabled, it opens draft PRs only and never merges automatically."
      },
      {
        "q": "What happens to a repository binding if I click Remove binding?",
        "a": "Only the Mission Control project binding record is removed — no local or remote repository files are deleted. Until an admin binds it again, agents reporting git state for that project receive 404."
      }
    ],
    "relatedSlugs": [
      "git-workflows-pr-automation",
      "configure-projects-and-repos",
      "approvals-human-in-the-loop",
      "task-queue-and-claiming"
    ]
  },
  {
    "slug": "guide-extra-voice",
    "category": "Getting started",
    "title": "Walkthrough for /voice",
    "audience": "beginner",
    "summary": "Use the /voice Voice conversation page to talk with agents or take private text notes, choose a conversation target, control spoken replies and revisit saved session transcripts.",
    "keywords": [
      "voice",
      "voice conversation",
      "push to talk",
      "microphone",
      "speech recognition",
      "text to speech",
      "speak replies aloud",
      "operator notes",
      "voice session",
      "session history",
      "transcript",
      "talk to agent",
      "offline text mode",
      "browser speech"
    ],
    "readingMinutes": 6,
    "prerequisites": [
      "A Mission Control account and access to the /voice page",
      "A modern browser for optional microphone or speech-synthesis features (typing works in any browser)"
    ],
    "routesCovered": [
      "/voice"
    ],
    "steps": [
      {
        "title": "Open Voice conversation and read the privacy notice",
        "body": "In the left sidebar, find the Fleet group and click Voice (or open /voice directly). The page is titled Voice conversation and offers two ways to use it: speak naturally to an agent, or capture free operator notes. Click New session at the top right any time you want a clean slate. Read the blue shield banner before using your microphone: browser speech recognition may send audio to the browser vendor's speech service. Text mode is 100% offline from speech vendors and never requires a microphone. Spoken replies use your browser's speech synthesis — pick a local system voice in your browser or OS settings for local-only playback, because cloud voices can send text to their provider. If your browser lacks speech recognition (for example Firefox), an info banner appears and the mic button is replaced by a disabled Voice input unavailable button, while typing and history work fully.",
        "image": "/guides/guide-extra-voice/step-1.webp",
        "imageAlt": "Voice conversation page header with New session button and speech privacy notice banner",
        "caption": "Voice lives under Fleet in the sidebar; the top banner explains local vs cloud speech trade-offs.",
        "callouts": [],
        "expectedResult": "You should see the Voice conversation heading, the New session button and the blue speech privacy notice explaining text mode and spoken replies."
      },
      {
        "title": "Choose a target and spoken-reply setting",
        "body": "Before sending your first message, use Conversation target to choose between Workspace notes (no agent reply) — shown as Operator notes only with a blue dot — or a specific registered agent shown as name (status) with a colored presence dot. Notes-only turns are saved privately in your session without routing to an agent chat channel; picking an agent sends your turns to that agent's chat channel. Next, decide whether to enable Speak replies aloud, which uses your browser's speechSynthesis and prefers local system voices (this checkbox is disabled if the browser does not support speech synthesis). The session is created automatically when you send your first message. Once a session is active, the target is locked — as in this screenshot — and you must click New session to switch to a different agent.",
        "image": "/guides/guide-extra-voice/step-2.webp",
        "imageAlt": "Active voice session header with End session button, locked Conversation target dropdown and Speak replies aloud checkbox",
        "caption": "During an active session the Conversation target is locked; click New session to change it.",
        "callouts": [],
        "expectedResult": "You should see the Conversation target dropdown, the Speak replies aloud checkbox and — once a session is active — the helper note that the target is locked until you choose New session."
      },
      {
        "title": "Use starter prompts or type your first message",
        "body": "While a session is empty, the transcript area shows What would you like to talk through? with four clickable starter prompt chips: Summarize open tasks in this workspace, What approvals are waiting on me?, Which agents are currently online?, and Draft a status update for today. Clicking a chip does not send it immediately — it copies the text into your message composer and focuses the box so you can edit before sending. Type or edit in the input field (up to 4,000 characters) and press Enter or click Send. Before any message exists, the placeholder reads Type a message — your session starts when you send; in an active session it reads Type a message and press Enter. Sending your first message creates the session in your local backend automatically, and new turns appear in the transcript with automatic scrolling to the latest message.",
        "image": "/guides/guide-extra-voice/step-3.webp",
        "imageAlt": "Empty voice transcript area with four clickable starter prompt chips and composer helper text",
        "caption": "Starter prompt chips copy text into the composer so you can review or edit it first.",
        "callouts": [],
        "expectedResult": "You should see your typed or prompt-filled message appear in the transcript after clicking Send (or pressing Enter), with a status confirmation such as Note saved to session or Message sent to agent."
      },
      {
        "title": "Speak with Push to talk and follow replies",
        "body": "If your browser supports speech recognition, the mic button below the transcript shows Push to talk. Click it (or Stop listening to finish early) and speak after the status changes to Listening… speak now; interim words appear as You · speaking… and your finalized sentence is sent automatically, with status moving through Sending to agent… and back to Ready to talk. If microphone access is denied or no speech is heard, an error banner explains what happened (with a Dismiss button) and typing always remains available. In the transcript, your messages align right under You (with a speech badge when spoken) and agent replies align left under the agent's name; system notices appear centered. For sessions bound to an agent, Mission Control syncs new agent replies into the active session every 3 seconds — and reads them aloud if Speak replies aloud is enabled.",
        "image": "/guides/guide-extra-voice/step-4.webp",
        "imageAlt": "Voice transcript with operator and agent message bubbles plus Ready to talk status, Push to talk button and Send input",
        "caption": "A live two-turn session transcript above the Ready to talk status bar and Push to talk button.",
        "callouts": [],
        "expectedResult": "You should see your spoken or typed turns in the transcript and new agent replies appear automatically within about 3 seconds when targeting an agent."
      },
      {
        "title": "End, resume and revisit sessions in history",
        "body": "The Session history card on the right lists up to 50 of your saved sessions with their title, an active or ended badge, the target agent (or Notes only), turn count and timestamp. Click any card in the list to load its transcript into the main panel. To close a conversation cleanly, click End session in the session card header: the microphone and spoken playback stop, and the transcript becomes read-only with an Ended / Session ended state. An amber banner then offers Resume as new session, which starts a fresh session pre-selected with the same agent target (the old transcript stays safely stored in Session history rather than being copied into the new thread). Remember that New session at the top of the page also ends an active session first before resetting your view.",
        "image": "/guides/guide-extra-voice/step-5.webp",
        "imageAlt": "Session history panel with a saved active session card showing title, agent name, turn count and timestamp",
        "caption": "Saved conversations live in Session history and can be reopened with one click.",
        "callouts": [],
        "expectedResult": "You should see clicked history sessions load their messages in the left panel, and ended sessions display the read-only banner with the Resume as new session button."
      },
      {
        "title": "Optional: manage voice sessions via the API",
        "body": "Everything the Voice page does is backed by a local REST API under /api/mc/voice, useful if you want to script note capture or build a custom client. Sessions and turns are stored in your local Mission Control backend just like browser sessions. Create a session with POST /api/mc/voice/sessions (pass agent_id as null for notes-only mode or an agent ID to route messages), add turns with POST /api/mc/voice/sessions/{id}/turns (source set to text or speech, max 4,000 characters), and poll POST /api/mc/voice/sessions/{id}/sync for new agent replies. Close a session with POST /api/mc/voice/sessions/{id}/end, and list previous sessions with GET /api/mc/voice/sessions?status=all.",
        "image": "/guides/guide-extra-voice/step-6.webp",
        "imageAlt": "Terminal card with curl examples for listing, creating, adding turns, syncing and ending voice sessions",
        "caption": "Voice REST endpoints mirror the buttons on the /voice page and use bearer authentication.",
        "callouts": [],
        "expectedResult": "You should see API calls return saved session objects and turn records that also appear in the /voice Session history panel when opened in the browser."
      }
    ],
    "faq": [
      {
        "q": "Does Voice mode work without sending audio to a cloud service?",
        "a": "Text mode is 100% offline from speech vendors and works without a microphone. Browser speech recognition may send audio to your browser vendor's speech service, and cloud speech-synthesis voices can send reply text to their provider, so choose text input and local system voices for maximum privacy."
      },
      {
        "q": "Why is my Push to talk button missing or disabled?",
        "a": "Browsers that do not expose SpeechRecognition (such as Firefox or some headless browsers) show a disabled Voice input unavailable button. Also, when viewing an ended session, Push to talk is disabled until you start or resume a new session."
      },
      {
        "q": "Why can't I change the Conversation target dropdown?",
        "a": "Targets are locked while a session is active so messages do not split across agents. Click New session at the top right to end the current session and pick a different target."
      },
      {
        "q": "What is the difference between Resume as new session and loading a history item?",
        "a": "Clicking a Session history card reopens that saved transcript (read-only if ended). Resume as new session starts a brand-new session with the same agent target, keeping the previous transcript intact in history."
      }
    ],
    "relatedSlugs": [
      "operator-chat-messages",
      "workers-and-agent-roster",
      "connect-an-agent-wizard",
      "first-run-setup-create-admin"
    ]
  },
  {
    "slug": "install-with-docker-compose",
    "category": "Getting started",
    "title": "Install and run Mission Control with Docker Compose",
    "audience": "beginner",
    "summary": "Start a local self-hosted Mission Control stack with Docker Compose, verify the api and web containers are healthy, open port 3100, create an admin and find where data is stored.",
    "keywords": [
      "docker compose",
      "install mission control",
      "self hosted",
      "port 3100",
      "localhost:3100",
      "docker compose up",
      "docker compose ps",
      "docker volumes",
      "mc-data",
      "sqlite",
      "postgres profile",
      "first admin setup",
      "local install",
      "docker compose down",
      "healthcheck",
      "make compose-up"
    ],
    "readingMinutes": 7,
    "prerequisites": [
      "Docker Desktop (or Docker Engine) with the Compose v2 plugin, version 2.24 or newer",
      "A copy of the OSS repository on your computer",
      "Ports 3100 and 4100 free on your machine"
    ],
    "routesCovered": [
      "/setup",
      "/",
      "/system"
    ],
    "steps": [
      {
        "title": "Configure .env and run docker compose up -d --build",
        "body": "Open a terminal in the repository root (the folder containing docker-compose.yml) and confirm Docker's Compose v2 plugin is version 2.24 or newer with docker compose version. Copy the example environment file with cp .env.example .env — its defaults keep both published ports bound to 127.0.0.1 (local-only loopback, not exposed to your network) and leave DATABASE_URL empty so the API uses SQLite. Then run docker compose up -d --build: the -d flag runs containers detached in the background and --build builds the flightplan-mission-control-api:local and flightplan-mission-control-web:local images from Dockerfile.api and Dockerfile.web. Compose starts the api service first (with its own healthcheck on /api/health and restart: unless-stopped policy) and only starts web on port 3100 once api is healthy. make compose-up runs the exact same command if you have make.",
        "image": "/guides/install-with-docker-compose/step-1.webp",
        "imageAlt": "Terminal card showing docker compose version, cp .env.example .env and docker compose up -d --build",
        "caption": "Copy .env.example to .env, then build and start the stack detached with docker compose up -d --build.",
        "callouts": [],
        "expectedResult": "You should see Docker build both local images and report the api container Healthy and the web container Started (or Running) without errors."
      },
      {
        "title": "Verify containers with docker compose ps and health checks",
        "body": "Confirm both services are running by executing docker compose ps (the brief covers this as your main readiness check). Under STATUS, both the api and web containers should show Up with (healthy) once their healthchecks pass — web checks http://127.0.0.1:3100/ every 15 seconds and api checks /api/health every 10 seconds. You will also see PORTS mapped as 127.0.0.1:4100->4100/tcp for the API and 127.0.0.1:3100->3100/tcp for the web app. To verify the API directly, run curl -fsS http://localhost:4100/api/health — it returns JSON with status set to ok, the API version and a timestamp. If anything stays starting or unhealthy, inspect logs with docker compose logs -f (Ctrl+C stops watching logs without stopping containers). You can also run ./scripts/smoke.sh (or make smoke) to run automated checks of API health, auth and the web shell.",
        "image": "/guides/install-with-docker-compose/step-2.webp",
        "imageAlt": "Terminal card showing docker compose ps healthy status output, curl to /api/health and logs commands",
        "caption": "Both api and web should report (healthy) in docker compose ps and respond on their loopback ports.",
        "callouts": [],
        "expectedResult": "You should see api and web containers listed with healthy status and ports 4100 and 3100 bound on 127.0.0.1, and curl to /api/health returns JSON containing status ok."
      },
      {
        "title": "Create the first admin on port 3100",
        "body": "Once the web container is healthy, open http://localhost:3100/setup in your browser. On a brand-new container volume with no users yet, you will see the Set up Mission Control panel with Your name, Email, Password (at least 8 characters) and Confirm password fields and a Create admin account button. Everything stays on your machine — built-in email/password login needs no external identity provider. Click Create admin account to create the first administrator and sign in. Note that setup can only run once: the screenshot here was captured on an instance that already has an admin, so instead of the password form it shows an info banner saying the instance is already initialized and offers a Go to sign in link (plus a Sign in link below). Click Go to sign in — or open http://localhost:3100 directly — to reach the login screen.",
        "image": "/guides/install-with-docker-compose/step-3.webp",
        "imageAlt": "Set up Mission Control page showing local-first intro and already-initialized panel with Go to sign in link",
        "caption": "On a fresh install /setup shows the admin form; once initialized (shown here) it offers Go to sign in.",
        "callouts": [],
        "expectedResult": "You should see the Set up Mission Control page on http://localhost:3100 — the Create admin account form on a fresh install, or Go to sign in when an admin already exists."
      },
      {
        "title": "Sign in and explore the Overview dashboard",
        "body": "After signing in at http://localhost:3100 with your admin email and password, you land on the Overview page (route /). It greets you with the Workspace overview eyebrow, the Overview heading and a live Refresh action, and summarizes your installation in four stat cards: Projects, Agents, Open tasks and Pending approvals (plus unread messages). Below, Recent audit activity shows the latest recorded events on your instance with an Audit log link, and the Quick actions panel gives one-click starting points such as Create a project (Group tasks and chat) and Register an agent (Issue a scoped token) and Request approval. Your browser session uses a locally issued bearer token that expires after FMC_SESSION_TTL_HOURS (default 720 hours = 30 days). From here you can also open System in the sidebar's System group to see live process, disk and database metrics for the running stack.",
        "image": "/guides/install-with-docker-compose/step-4.webp",
        "imageAlt": "Overview dashboard after signing in showing summary tiles, Recent audit activity and Quick actions",
        "caption": "After signing in at http://localhost:3100 you land on the Overview dashboard.",
        "callouts": [],
        "expectedResult": "You should see the Overview dashboard with project, agent, open task and approval counts, Recent audit activity and the Quick actions panel."
      },
      {
        "title": "Know where local data is stored",
        "body": "Docker Compose stores your live API data on a named Docker volume called mc-data, mounted at /data inside the api container (FMC_DATA_DIR is set to /data). Because DATABASE_URL defaults to empty, the SQLite database lives at /data/mc.sqlite3, and uploaded files and local artifacts are saved under /data (such as /data/files). Data written there survives container restarts and even docker compose down. You can list those files from your host with docker compose exec api ls -la /data and copy the database file out with docker compose cp api:/data/mc.sqlite3 ./mc-backup.sqlite3 (stop the api container briefly first if you want a completely quiet snapshot, then start it again). If you ever enable the optional PostgreSQL profile instead, database data is stored separately in the fmc_pgdata named volume. Inside the panel, the System page's Disk usage card also shows storage used by the Mission Control data directory.",
        "image": "/guides/install-with-docker-compose/step-5.webp",
        "imageAlt": "Terminal card explaining mc-data mounted at /data, SQLite file path and volume inspection and backup commands",
        "caption": "Live API data persists in the mc-data named volume mounted at /data (SQLite at /data/mc.sqlite3).",
        "callouts": [],
        "expectedResult": "You should see /data/mc.sqlite3 listed when running docker compose exec api ls -la /data, and a local backup file appears after docker compose cp."
      },
      {
        "title": "Stop, restart and optionally use PostgreSQL",
        "body": "To stop the stack without losing anything, run docker compose down — this stops and removes the containers but keeps named volumes (mc-data and fmc_pgdata), so running docker compose up -d later brings everything back with your accounts and tasks intact. If you edit NEXT_PUBLIC_API_URL in .env (the browser-facing API URL), rebuild just the web image with docker compose up -d --build web because that URL is baked in at build time. For an optional PostgreSQL database instead of SQLite, set matching DATABASE_URL and POSTGRES_PASSWORD values in .env and run docker compose --profile postgres up -d --build (or make compose-postgres); a postgres:16-alpine container then starts with its own healthcheck. Be careful with docker compose down -v: the -v flag deletes the named data volumes and permanently erases your database — never run it unless you have a backup and intend to reset the instance.",
        "image": "/guides/install-with-docker-compose/step-6.webp",
        "imageAlt": "Terminal card with docker compose down, up -d, web rebuild and optional postgres profile commands and volume warning",
        "caption": "Normal docker compose down keeps volumes; only docker compose down -v deletes stored data.",
        "callouts": [],
        "expectedResult": "You should see docker compose down stop the services, and a subsequent docker compose up -d bring the panel back on http://localhost:3100 with your data still present."
      }
    ],
    "faq": [
      {
        "q": "Why are ports bound to 127.0.0.1 instead of 0.0.0.0?",
        "a": "Compose publishes 4100 and 3100 on FMC_BIND, which defaults to 127.0.0.1 so only your own computer can reach the panel and API. Only change FMC_BIND (for example to 0.0.0.0 behind a TLS reverse proxy) if you deliberately want network access."
      },
      {
        "q": "What happens if I run docker compose down?",
        "a": "It stops and removes the containers and default networks, but keeps named volumes such as mc-data. Your SQLite database, projects and user accounts are preserved and reappear when you run docker compose up -d."
      },
      {
        "q": "Why does /setup not show the Create admin account form?",
        "a": "Setup only runs once per database. If an admin account already exists (or your named volume already has data from an earlier run), /setup shows an already-initialized notice with a Go to sign in link instead."
      },
      {
        "q": "How do I switch from SQLite to PostgreSQL later?",
        "a": "Start with DATABASE_URL pointing at postgresql+psycopg://... and POSTGRES_PASSWORD set in .env, then launch with docker compose --profile postgres up -d --build. Note that switching database engines does not automatically migrate existing SQLite rows into PostgreSQL."
      }
    ],
    "relatedSlugs": [
      "first-run-setup-create-admin",
      "run-with-local-dev-script",
      "mission-control-overview-tour",
      "open-source-docs-center"
    ]
  },
  {
    "slug": "run-with-local-dev-script",
    "category": "Getting started",
    "title": "Run Mission Control locally with make dev (no Docker)",
    "audience": "beginner",
    "summary": "Start the API on port 4100 and the web panel on port 3100 without Docker using make dev, understand the .venv and .dev-data layout, verify the UI and run smoke, test and typecheck targets.",
    "keywords": [
      "make dev",
      "local development",
      "no docker",
      "without docker",
      "4100 port",
      "3100 port",
      "scripts/dev.sh",
      "python virtualenv",
      ".venv",
      "uvicorn",
      "next dev",
      "hot reload",
      "make test",
      "make typecheck",
      "make smoke",
      "sqlite local database",
      "FMC_SKIP_INSTALL"
    ],
    "readingMinutes": 7,
    "prerequisites": [
      "A local checkout of the repository with Makefile, api/, web/ and scripts/",
      "Python 3.12 available as python3 (or pass PYTHON=/path/to/python3.12)",
      "Node.js 20 and npm on your PATH",
      "bash and make installed (macOS or Linux)"
    ],
    "routesCovered": [
      "/",
      "/settings",
      "/system"
    ],
    "steps": [
      {
        "title": "Check Python, Node.js and available make targets",
        "body": "Open a terminal in the root of the repository (the folder that contains the Makefile, api/ and web/ directories). You do not need Docker for this setup. scripts/dev.sh checks for three things before starting: Python 3.12, Node.js 20 and npm. Run make help to list the local workflow targets: dev starts both servers, typecheck checks the web TypeScript types, smoke checks a running stack, and test runs the API, web, CLI and agent test suites. If your default python3 is an older version, find a Python 3.12 binary and pass it later with PYTHON=.",
        "image": "/guides/run-with-local-dev-script/step-1.webp",
        "imageAlt": "Terminal showing Python 3.12 and Node.js 20 versions and make help target list",
        "caption": "Confirm Python 3.12 and Node.js 20 before running make dev from the repository root.",
        "callouts": [],
        "expectedResult": "You should see Python 3.12.x and a v20.x Node version printed, and make help should list dev, test, test-api and typecheck."
      },
      {
        "title": "Start the API and web servers with make dev",
        "body": "Run make dev at the repo root. It calls scripts/dev.sh, which creates a Python virtual environment in a repo-root folder named .venv (keeping api/ clean) and installs the API dependencies from api/requirements.txt into it. If web/node_modules is missing, it runs npm ci (or npm install when there is no lockfile) inside web/. It stores local SQLite data in .dev-data/mc.sqlite3 by default and sets NEXT_PUBLIC_API_URL to http://localhost:4100 so the web app knows where to reach the API. Uvicorn serves the API on 127.0.0.1:4100 with --reload and Next.js serves the web panel on port 3100. Press Ctrl+C in this same terminal window to stop both processes together; if either process crashes, the script stops the other one too.",
        "image": "/guides/run-with-local-dev-script/step-2.webp",
        "imageAlt": "Terminal running make dev with virtualenv setup and API and web URLs on ports 4100 and 3100",
        "caption": "First run of make dev builds .venv and installs dependencies before starting both servers.",
        "callouts": [],
        "expectedResult": "You should see ==> API http://localhost:4100 and ==> Web http://localhost:3100 lines, Uvicorn startup messages and the prompt Press Ctrl+C to stop."
      },
      {
        "title": "Open the Overview dashboard on localhost:3100",
        "body": "Leave make dev running and open http://localhost:3100 in your browser. Sign in with your local admin account (or complete first-run setup if this is a brand-new database), then open Overview from the left sidebar. The Overview page sums up Projects, Agents, Open tasks, Pending approvals and Unread messages in five cards, with Recent audit activity on the left and Quick actions (Create a project, Register an agent, Request approval, Connect via MCP) on the right. It refreshes itself while the tab is visible, and you can also click Refresh. Note that these guide screenshots were captured on a separate test instance (the next step's API connection card shows its port 127.0.0.1:4210); with make dev your API endpoint will be localhost:4100 (or 127.0.0.1:4100).",
        "image": "/guides/run-with-local-dev-script/step-3.webp",
        "imageAlt": "Overview dashboard in Mission Control with five metric cards, audit activity and quick actions",
        "caption": "The Overview page at http://localhost:3100 loads live data from your local API process.",
        "callouts": [],
        "expectedResult": "You should see the Overview heading and summary cards load without connection errors, and the API connection card on /settings should point at your local API port (4100 by default)."
      },
      {
        "title": "Confirm settings and the API connection on Settings",
        "body": "In the left sidebar under SYSTEM, click Settings to open /settings. The Instance profile card shows your instance name, Default model provider (such as local_models), Default model ID and Timezone. Edits stay on screen only until you click Save settings (Reset restores the last saved values), and saving writes them to the local database without restarting make dev. On the right, the Local account card confirms which user you signed in as and stores a browser token under fmc_token. Just below it, the API connection card shows the API base URL the web panel is calling. scripts/dev.sh sets this from NEXT_PUBLIC_API_URL, which defaults to http://localhost:<API_PORT> — so port 4100 unless you overrode it.",
        "image": "/guides/run-with-local-dev-script/step-4.webp",
        "imageAlt": "Instance profile form with Save settings button alongside Local account and API connection cards",
        "caption": "Settings shows your instance defaults, browser session account and the API base URL in use.",
        "callouts": [],
        "expectedResult": "You should see your instance name in Instance profile and an API connection address pointing at your local API port."
      },
      {
        "title": "Verify the live API process on the System page",
        "body": "Open System from the sidebar (/system) to confirm the backend itself is healthy. This page reports live resource, database and fleet metrics and refreshes automatically every 5 seconds, with a manual Refresh button at the top right. The CPU load & cores card shows host load averages, and Process memory shows the peak resident memory of the running API process (102 MB in this example capture). Because these numbers are read from the backend API rather than from static web files, seeing fresh values here is a quick proof that Uvicorn on port 4100 is running and answering requests.",
        "image": "/guides/run-with-local-dev-script/step-5.webp",
        "imageAlt": "System page cards showing CPU load and cores and Process memory of the API process",
        "caption": "The System header and top metric cards show the API process is alive and reporting.",
        "callouts": [],
        "expectedResult": "You should see numeric values in CPU load & cores and Process memory and an Updated timestamp that changes every few seconds."
      },
      {
        "title": "Run make smoke, tests and typechecks",
        "body": "While make dev is running, open a second terminal in the same repository folder and run make smoke. It executes scripts/smoke.sh, which checks GET /api/health, GET /api/auth/status (for setup_required and local_enabled), the auth guard on GET /api/mc/overview (a 401 without a bearer token is expected and means security is working) and the HTML shell on the web root. Before running Python tests, activate the virtualenv with source .venv/bin/activate so python3 resolves to .venv/bin/python3 and finds pytest and API dependencies; otherwise pass an absolute interpreter path such as make PYTHON=\"$PWD/.venv/bin/python\" test-api. Then make typecheck runs npm run typecheck in web/, and make test runs test-api (pytest), test-web (vitest via npm test), test-cli and test-agent (each skipped cleanly when that folder or its tests are absent).",
        "image": "/guides/run-with-local-dev-script/step-6.webp",
        "imageAlt": "Terminal running make smoke with passing checks, activating .venv and running typecheck and tests",
        "caption": "make smoke checks both running servers; activate .venv before make test for API dependencies.",
        "callouts": [],
        "expectedResult": "You should see Smoke checks passed from make smoke and green test/typecheck runs after activating the virtualenv."
      },
      {
        "title": "Change ports or skip reinstalls on later runs",
        "body": "If ports 4100 or 3100 are busy (for example by a Docker stack), pass API_PORT and WEB_PORT to make dev, such as API_PORT=4200 WEB_PORT=3200 make dev. scripts/dev.sh automatically derives NEXT_PUBLIC_API_URL from API_PORT unless you set NEXT_PUBLIC_API_URL yourself. Once .venv and web/node_modules are installed, FMC_SKIP_INSTALL=1 make dev makes faster restarts skip dependency installation (it exits with an error instead of installing if uvicorn or node_modules is missing, so omit the flag after dependency changes). When using custom ports, pass API_URL and WEB_URL to make smoke to match. You can also override PYTHON to point at a specific Python 3.12 executable or FMC_DATA_DIR to move the local data directory.",
        "image": "/guides/run-with-local-dev-script/step-7.webp",
        "imageAlt": "Terminal examples for overriding API_PORT and WEB_PORT and using FMC_SKIP_INSTALL=1",
        "caption": "Environment variables let you change ports, data location and install behavior without editing files.",
        "callouts": [],
        "expectedResult": "You should see make dev print your custom ports (for example 4200 and 3200) and serve the panel on the new web port."
      }
    ],
    "faq": [
      {
        "q": "Port 4100 or 3100 is already in use. What should I do?",
        "a": "Either stop the process using that port (for example stop a local Docker stack with make docker-down) or start on free ports with API_PORT=4200 WEB_PORT=3200 make dev. If you only change API_PORT, NEXT_PUBLIC_API_URL is updated automatically by scripts/dev.sh."
      },
      {
        "q": "Why does make test-api fail to find modules or pytest?",
        "a": "The Makefile defaults PYTHON to python3, which points at your system Python unless the virtualenv is active. Run source .venv/bin/activate first, or pass make PYTHON=\"$PWD/.venv/bin/python\" test-api so the cd into api/ or cli/ does not break a relative interpreter path."
      },
      {
        "q": "Where is my local data stored, and how do I reset it?",
        "a": "By default scripts/dev.sh sets FMC_DATA_DIR to .dev-data at the repo root and builds a SQLite DATABASE_URL pointing at .dev-data/mc.sqlite3. To start over with an empty database, stop make dev, back up the .dev-data folder, remove the sqlite file inside it, and run make dev again."
      },
      {
        "q": "Do I need Docker or PostgreSQL for make dev?",
        "a": "No. make dev runs the API and web servers directly on your machine and stores data in a local SQLite file (.dev-data/mc.sqlite3), so neither Docker nor PostgreSQL is required. PostgreSQL is only used if you deliberately start the optional postgres Docker Compose profile (make compose-postgres) and set DATABASE_URL."
      },
      {
        "q": "Why do the guide screenshots show port 4210 instead of 4100?",
        "a": "The screenshots were captured against a separate local test instance that used port 4210. When you run make dev without overrides, your web app runs on 3100 and talks to your API on 4100, which you can confirm in the API connection card on /settings."
      }
    ],
    "relatedSlugs": [
      "install-with-docker-compose",
      "install-fmc-cli-and-login",
      "mission-control-overview-tour",
      "system-metrics-and-health",
      "first-run-setup-create-admin"
    ]
  },
  {
    "slug": "install-fmc-cli-and-login",
    "category": "Getting started",
    "title": "Install the fmc CLI and log in from your terminal",
    "audience": "beginner",
    "summary": "Install the fmc command from the repo's cli/ and agent/ folders, check fmc login flags, initialize config with fmc init, log in with email and password, and verify your saved session and API connection.",
    "keywords": [
      "fmc cli",
      "fmc install",
      "fmc login",
      "fmc init",
      "--email",
      "--password",
      "cli config",
      "~/.config/fmc/config.json",
      "FMC_CONFIG",
      "FMC_API_URL",
      "FMC_TOKEN",
      "mode 0600",
      "agent pair",
      "fmc agent enroll",
      "integration test",
      "command line login"
    ],
    "readingMinutes": 7,
    "prerequisites": [
      "Python 3.9 or newer (3.12 recommended) with venv and pip",
      "A local checkout of the repository containing agent/ and cli/",
      "A running Mission Control API (default http://localhost:4100, for example via make dev)",
      "An existing local admin user account and password from first-run setup"
    ],
    "routesCovered": [
      "/settings",
      "/connect"
    ],
    "steps": [
      {
        "title": "Install fmc from the agent/ and cli/ folders",
        "body": "The CLI lives in cli/ and is published as the Python package fmc-cli (version 0.1.0 in cli/pyproject.toml). It depends on the sibling package fmc-agent in ../agent, so install both together from the repository root rather than installing cli/ alone. Creating a small virtualenv such as .venv-cli keeps these packages separate from your system Python (or you can activate the repo's .venv from make dev). Python 3.9 or newer is required, and httpx is pulled in automatically. Installing with pip in editable mode (-e) exposes the fmc console entry point (mapped to fmc_cli.main:entrypoint), and fmc --version should print fmc 0.1.0. An isolated installer script also exists at scripts/install-agent.sh if you prefer a prebuilt layout.",
        "image": "/guides/install-fmc-cli-and-login/step-1.webp",
        "imageAlt": "Terminal creating a .venv-cli virtualenv, installing ./agent and ./cli and checking fmc --version",
        "caption": "Install both ./agent and ./cli in editable mode so the fmc command and its runtime are available.",
        "callouts": [],
        "expectedResult": "You should see fmc --version print fmc 0.1.0 and which fmc point inside your active virtualenv's bin directory."
      },
      {
        "title": "Check subcommands and fmc login flags",
        "body": "Run fmc --help (or fmc -h) to see the six available subcommands: init, login, agent (enroll, pair, run), mcp (serve), integration (test) and tui. Global --version prints the version. To check login options on your own machine, run fmc login --help. Its options are --api-url (Mission Control API URL; default: FMC_API_URL or config), --token (Bearer token; default: FMC_TOKEN or stored login), --config (path to fmc CLI config; default: FMC_CONFIG or ~/.config/fmc/config.json), --email (Account email) and --password (help text reads: Account password (prefer prompting or FMC_PASSWORD)). Notice that --config and --api-url belong AFTER the subcommand name: write fmc login --config ./work.json, not fmc --config ./work.json login.",
        "image": "/guides/install-fmc-cli-and-login/step-2.webp",
        "imageAlt": "Terminal output of real fmc --help (six subcommands including mcp) and fmc login --help listing api-url, token, config, email and password options",
        "caption": "Both mcp and all five login options (--api-url, --token, --config, --email, --password) appear in real help output; place flags after login.",
        "callouts": [],
        "expectedResult": "You should see all six subcommands (init, login, agent, mcp, integration, tui) in fmc --help and --api-url, --token, --config, --email and --password listed in fmc login --help."
      },
      {
        "title": "Initialize the CLI config with fmc init",
        "body": "Run fmc init --api-url http://localhost:4100 to write your initial config file. By default it writes ~/.config/fmc/config.json with file permissions 0600 (only the owning user can read or write it) inside a directory with permissions 0700. On success it prints Wrote ... (mode 0600), API URL: ..., and a hint to run fmc login next. If the default http://localhost:4100 is already right for you, you can omit --api-url, or set the FMC_API_URL environment variable. Re-running fmc init on an existing file without --force fails safely with exit code 1 and an error telling you to use --force to overwrite; fmc init --force --api-url http://localhost:4100 updates the URL while keeping other saved fields such as a token. To use a different file altogether, pass --config PATH after init or set FMC_CONFIG. You can also skip fmc init entirely and pass --api-url on fmc login — login creates or updates the same file.",
        "image": "/guides/install-fmc-cli-and-login/step-3.webp",
        "imageAlt": "Terminal running fmc init with mode 0600 output and refusal to overwrite without --force",
        "caption": "fmc init writes ~/.config/fmc/config.json at mode 0600 and protects it from accidental overwrites.",
        "callouts": [],
        "expectedResult": "You should see Wrote ... (mode 0600) and API URL: http://localhost:4100, and a second plain fmc init should exit with code 1 unless --force is passed."
      },
      {
        "title": "Log in with email and password",
        "body": "Run fmc login --email admin@example.com (using your own admin email). Because you are in an interactive terminal and omit --password, fmc prompts with Password: using a hidden prompt (getpass) so your password never appears on screen. It sends your credentials to POST /api/auth/login on the configured API URL, receives a session token and user details, and saves api_url, token and email to ~/.config/fmc/config.json (0600) — your password itself is NOT stored. It prints Logged in as followed by your name, email and role, and a Saved session to ... (mode 0600) line. The --password flag works for non-interactive scripts, and FMC_EMAIL plus FMC_PASSWORD environment variables are supported for CI, but inline passwords can end up in shell history. If stdin is not interactive (for example piped input or CI) and you omit credentials, fmc fails with exit code 1 instead of prompting.",
        "image": "/guides/install-fmc-cli-and-login/step-4.webp",
        "imageAlt": "Terminal showing interactive fmc login Password prompt, Logged in as line and password flag alternatives",
        "caption": "fmc login exchanges email and password for a bearer token and stores only the token in config.json.",
        "callouts": [],
        "expectedResult": "You should see Logged in as followed by your user name, email and role, and a Saved session to ... (mode 0600) confirmation."
      },
      {
        "title": "Verify file permissions and test the connection",
        "body": "Check the file mode with ls -l ~/.config/fmc/config.json: the permissions column should start with -rw------- (0600). Never paste the raw file into chat or logs because it holds your session token; a short Python snippet can print the keys with token replaced by a placeholder. To prove the saved token works against the live API, run fmc integration test local_models — it calls POST /api/mc/integrations/local_models/test with your stored token and prints OK: local_models (exit code 0) or FAILED: local_models (exit code 1) along with the server's message. Other test types are flightplan, s3, hosting and agentic_hosting. You can also run fmc tui --once to print one fleet dashboard frame and exit (omit --once for an auto-refreshing view, or adjust --interval, default 5 seconds). Commands can override stored auth for a single run with --token or FMC_TOKEN.",
        "image": "/guides/install-fmc-cli-and-login/step-5.webp",
        "imageAlt": "Terminal verifying 0600 permissions, printing redacted config keys and passing fmc integration test local_models",
        "caption": "Confirm mode 0600 without printing your token, then make an authenticated API call to verify login.",
        "callouts": [],
        "expectedResult": "You should see -rw------- in ls -l and a redacted config summary; fmc integration test local_models should reach the API with your token (OK: local_models when that integration is healthy, or a server message rather than a not-logged-in error)."
      },
      {
        "title": "Match your CLI session to Local account in Settings",
        "body": "Open Settings (/settings) in the web panel and look at the right-hand Local account and API connection cards. Local account shows the name, email and Role badge (such as Admin) of your browser session, and its note explains that browser sessions keep a bearer token in local storage under fmc_token. Your CLI token is stored separately on disk in ~/.config/fmc/config.json — clicking Sign out in the browser removes fmc_token from this browser only and does not clear your CLI config. Compare the email in Local account with the email printed by your redacted check, and check that the API connection URL shown in the web card points to the same backend as your CLI's api_url. In a make dev setup, both should target your local API on port 4100 (the screenshot was captured on a test instance using 127.0.0.1:4210).",
        "image": "/guides/install-fmc-cli-and-login/step-6.webp",
        "imageAlt": "Local account card showing admin user and fmc_token note above the API connection card",
        "caption": "Local account holds the browser session token; the CLI stores its own token in ~/.config/fmc/config.json.",
        "callouts": [],
        "expectedResult": "You should see your account's email and role in Local account and an API connection URL that matches the CLI's configured API host and port."
      },
      {
        "title": "Connect an agent without reusing your admin password",
        "body": "After logging in on your workstation, you do not need to put your admin password on agent machines. Open Connect an agent (/connect). In Mint enrollment code on the left, safe scopes are preselected under Token scopes (tasks:read, tasks:write and more). Enter a Label / new agent name, leave Bind to an existing agent on Create a new agent on claim, and pick a Lifetime (30 minutes here; 15 minutes to 24 hours available). Scroll to the bottom of the card and click Generate one-time code. A Save this pairing code now card appears with Copy code and a Copy command button for fmc agent pair --code <code> --api-url <api-url>. Run that on the agent host: it claims the code without a login token and writes ~/.config/fmc/agent.json (mode 0600). The raw code appears only once and expires at the shown time; Recent enrollment codes on the right shows metadata only, never raw codes (here in its No enrollment codes yet state). With an admin login you can also run fmc agent enroll --name worker-1 --role builder.",
        "image": "/guides/install-fmc-cli-and-login/step-7.webp",
        "imageAlt": "Connect an agent viewport showing Mint enrollment code fields, Token scopes and Recent enrollment codes",
        "caption": "Choose a label, lifetime and safe token scopes on /connect; the submit button sits at the bottom of the form.",
        "callouts": [],
        "expectedResult": "You should see the Mint enrollment code form with Label / new agent name, Bind to an existing agent, Lifetime and Token scopes checkboxes, beside the Recent enrollment codes card."
      }
    ],
    "faq": [
      {
        "q": "How do I log out or switch accounts with fmc?",
        "a": "There is no fmc logout subcommand in this release. To switch accounts, run fmc login --email other@example.com (or pass a different --config file); a successful login overwrites the stored token and email. To clear saved credentials entirely, delete ~/.config/fmc/config.json. Signing out in the web UI only clears the browser's fmc_token key."
      },
      {
        "q": "Should I use the --password flag?",
        "a": "It exists and works, and its own help text says to prefer prompting or FMC_PASSWORD. Passing a real password on the command line can leave it in shell history and visible in process listings on multi-user machines. Use the interactive Password: prompt for daily use and keep FMC_PASSWORD for CI runners where history is disabled."
      },
      {
        "q": "Why did fmc init or non-interactive fmc login exit with code 1?",
        "a": "fmc init refuses to overwrite an existing file unless you add --force. For login, interactive terminals prompt for missing values, but non-interactive runs (such as CI scripts or piped commands) require --email (or FMC_EMAIL) and --password (or FMC_PASSWORD) up front and exit with code 1 when missing."
      },
      {
        "q": "How do I use separate CLI configs for different Mission Control servers?",
        "a": "Pass --config PATH after the subcommand (for example fmc login --config ~/.config/fmc/staging.json --api-url http://localhost:4100), or set FMC_CONFIG=/path/to/config.json in your shell. Each subcommand reads its config path from --config, then FMC_CONFIG, then ~/.config/fmc/config.json. Exit code 2 signals invalid configuration or usage errors, while 1 signals login or API failure."
      },
      {
        "q": "What if fmc login says login failed: invalid email or password?",
        "a": "Exit code 1 with that exact message means the API returned HTTP 401 or 403. Confirm you are using a user account created in Mission Control (not an agent token), that Caps Lock is off, and that --api-url / FMC_API_URL points at the right API server. Set FMC_DEBUG=1 to print a traceback when debugging other errors."
      }
    ],
    "relatedSlugs": [
      "run-with-local-dev-script",
      "first-run-setup-create-admin",
      "connect-an-agent-wizard",
      "register-and-manage-agents",
      "agent-detail-and-token-safety"
    ]
  },
  {
    "slug": "governance-rules-and-policies",
    "category": "Approvals & governance",
    "title": "Keep agents in bounds with Governance policies",
    "audience": "beginner",
    "summary": "Use Mission Control's governance guardrails across Approvals, Decision history, Refusals, Prompt Guard and governed Skills to keep agent actions reviewed, scoped and auditable.",
    "keywords": [
      "governance",
      "policies",
      "guardrails",
      "approvals",
      "refusals",
      "security settings",
      "prompt guard",
      "injection scanner",
      "decision history",
      "expiry",
      "scopes",
      "audit trail",
      "skill governance",
      "human in the loop",
      "rejected skills"
    ],
    "readingMinutes": 7,
    "prerequisites": [
      "A running Mission Control web panel and an account to sign in with",
      "Admin role recommended (fleet posture and skill approvals are admin-only)",
      "At least one registered agent or workspace with token scopes for policy examples"
    ],
    "routesCovered": [
      "/approvals",
      "/approvals/history",
      "/refusals",
      "/security",
      "/skills",
      "/audit",
      "/settings/mcp"
    ],
    "steps": [
      {
        "title": "Find governance routes and open the Approvals queue",
        "body": "In this release there is no single /governance URL in web/app — guardrails live across a few focused pages, linked in the left sidebar. Start on /approvals (Approvals, eyebrow HUMAN IN THE LOOP), where requests from agents and operators wait for a human decision and every decision is recorded in the audit log. The status pills across the top — Pending (2 selected here), Approved, Rejected, Expired, Cancelled and All — filter the queue with live counts. The other governance surfaces you will use next are Decision history (/approvals/history), the GOVERNANCE page Refusals (/refusals, rendered by web/app/refusals/page.tsx and components/governance/RefusalsWorkspace.tsx), Fleet Security & Prompt Guard (/security) and governed Skills (/skills). Use Refresh to reload the current filter.",
        "image": "/guides/governance-rules-and-policies/step-1.webp",
        "imageAlt": "Approvals page header with Decision history, Refresh, Request approval and status filter pills",
        "caption": "Open /approvals for human-in-the-loop decisions; governance guardrails span several sidebar pages.",
        "callouts": [],
        "expectedResult": "You should see the Approvals heading, Pending through All filter pills with counts, and the Decision history, Refresh and Request approval buttons."
      },
      {
        "title": "Approve, reject, cancel or set expiry on requests",
        "body": "Below the filter pills, each pending card shows its title (such as Rotate gateway signing key), a Pending badge, the requester (Alex Rivera here), creation time and controls on the right. Click Approve to let the action proceed, or Reject to stop it — rejecting opens a confirmation where an optional note explains why. Cancel withdraws a request (the Cancel approval dialog also asks for a reason), which is useful when a request is no longer needed. Click Expiry to open Set approval expiry and choose a TTL in minutes (the field starts at 60): after that time passes, the request automatically expires instead of waiting forever. For policy work, set expiries on time-sensitive operations like key rotation or deploys so an old approval cannot be executed days later, and approve narrowly rather than leaving everything in Pending.",
        "image": "/guides/governance-rules-and-policies/step-2.webp",
        "imageAlt": "Two pending approval cards with Approve, Reject, Cancel and Expiry buttons and request metadata",
        "caption": "Pending cards offer Approve, Reject, Cancel and an Expiry control with a TTL in minutes.",
        "callouts": [],
        "expectedResult": "You should see pending request cards with Approve, Reject, Cancel and Expiry buttons, or an empty filter state once you switch tabs after deciding."
      },
      {
        "title": "Audit decided requests in Decision history",
        "body": "Click Decision history on /approvals (or open /approvals/history directly) to review past outcomes in one place: Approved, rejected, expired and cancelled approvals along with decision notes, expiry metadata and actors. Use the outcome filter buttons (All outcomes is selected in this capture, beside Approved, Rejected, Expired and Cancelled) and the project dropdown to narrow what is shown — the page reports how many records match (Showing 2 records here). Click Export CSV to download the filtered history for audits or incident reviews, and Back to Approvals to return to the live queue. For non-approval events too (task creation, permission denials and admin changes), the sidebar's Audit log (/audit) is append-only and lets you filter by Action, Actor and Per page, then click Apply.",
        "image": "/guides/governance-rules-and-policies/step-3.webp",
        "imageAlt": "Decision history page with outcome filters, project dropdown and Export CSV button",
        "caption": "Decision history at /approvals/history filters settled requests and exports them as CSV.",
        "callouts": [],
        "expectedResult": "You should see the Decision history heading, Back to Approvals, Refresh and Export CSV buttons, and the outcome filter row."
      },
      {
        "title": "Investigate policy denials on Refusals (/refusals)",
        "body": "Open Refusals from the INSIGHTS group in the sidebar. Its eyebrow is literally GOVERNANCE, and the route is /refusals — this is the closest page to a dedicated governance log. While Approvals are requests that need a human yes/no, refusals are actions the workspace itself already blocked because of workspace policy, scopes or permissions. Use the Agent dropdown (All agents by default) and Reason (exact match) field — its placeholder suggests scope_denied or permission_denied — then click Apply filters. Reason matching is exact, not substring search, and Clear appears once a filter is entered. Toggle Auto-refresh off to Auto-refresh on (10s) for hands-off monitoring during agent runs. When rows exist, the table lists Time, Agent, Action, Reason, Target and a redacted Detail; when no blocks match, you see No refusals recorded, which is a healthy empty state, not an error.",
        "image": "/guides/governance-rules-and-policies/step-4.webp",
        "imageAlt": "Refusals page with GOVERNANCE eyebrow, Auto-refresh off, Agent and Reason filters and Apply filters",
        "caption": "The GOVERNANCE page lives at /refusals and records actions blocked by policy, scopes or permissions.",
        "callouts": [],
        "expectedResult": "You should see the GOVERNANCE eyebrow over Refusals, the Auto-refresh and Refresh buttons, and Agent and Reason (exact match) filters with Apply filters."
      },
      {
        "title": "Test prompt guardrails with the Prompt-injection scanner",
        "body": "Open Fleet Security & Prompt Guard at /security. The Prompt-injection & exfiltration scanner inspects prompts locally for injection and exfiltration patterns: pure regex rules run in memory and nothing is sent to an LLM or stored on the server. Because the Scan button stays disabled while the box is empty, click Load injection sample first (or Load clean sample for a benign baseline) to fill the textarea, then click Scan. You get a risk score, level, recommendation and the matched rules in the result area below. Paste an untrusted task description or tool instruction into Prompt text to scan to sanity-check it before feeding it to an agent. Treat this as a content-inspection aid that helps you spot risky instructions early, alongside — not a replacement for — token scopes and approvals.",
        "image": "/guides/governance-rules-and-policies/step-5.webp",
        "imageAlt": "Fleet Security and Prompt Guard page with sample buttons, prompt textarea and Scan button",
        "caption": "Prompt Guard runs local regex checks in memory; load a sample to enable the Scan button.",
        "callouts": [],
        "expectedResult": "You should see Load clean sample and Load injection sample buttons, the prompt textarea, and Scan enabled once text is present, returning a risk result when clicked."
      },
      {
        "title": "Review Fleet security posture and static guarantees",
        "body": "Scroll down on /security to Fleet security posture. Four stat cards summarize your current exposure: Refusals (24h) with a total policy refusals hint (0 and 0 here), Pending approvals (2), MCP tools exposed (27) and Provider profiles (0). Use these numbers as a quick health check: a rising 24h refusal count points you back to /refusals to see which agent or scope is bumping into limits, and pending approvals tells you whether work is stalled on human review. This section is admin-only — non-admin users see a notice that Fleet security posture is visible to admin users only. Beneath the stat cards (below this crop) sits Static security guarantees, listing per-request nonce Content-Security-Policy, microphone restricted to voice routes only, write-only BYOK provider secrets that are never serialized, and single-use short-lived agent pairing codes.",
        "image": "/guides/governance-rules-and-policies/step-6.webp",
        "imageAlt": "Fleet security posture stat cards for refusals, pending approvals, MCP tools and provider profiles",
        "caption": "Posture cards tie refusals, approvals and exposed tools together for a quick admin overview.",
        "callouts": [],
        "expectedResult": "You should see the Fleet security posture heading and four numeric cards for refusals, pending approvals, MCP tools and provider profiles when signed in as an admin."
      },
      {
        "title": "Govern capability packages on Skills",
        "body": "Alongside Refusals, Skills at /skills is the other page labeled with a GOVERNANCE eyebrow. It governs capability packages (instruction bundles such as SKILL.md): the page policy states that rejected content cannot ship and warned content needs an explicit privileged decision, and every version is scanned before it can ship. Admins see the New skill package button (plus review, approval, publishing and agent assignment controls as packages are created). Non-admin users get a read-only banner explaining that only admins can review, approve, publish or assign skill versions. In this capture the registry shows the No skill packages yet empty state (with its own New skill package button and a SKILL.md setup hint), so the clean baseline policy is simple: keep the list small, review scan warnings explicitly rather than rubber-stamping them, and assign only approved skill versions to the agents that actually need them.",
        "image": "/guides/governance-rules-and-policies/step-7.webp",
        "imageAlt": "Skills governance page header with New skill package button and empty registry state",
        "caption": "Skills under GOVERNANCE ship only approved capability versions and restrict decisions to admins.",
        "callouts": [],
        "expectedResult": "You should see the GOVERNANCE eyebrow and Skills heading, and either the New skill package button (admin) or the read-only banner (non-admin)."
      }
    ],
    "faq": [
      {
        "q": "Is there a /governance page in the web panel?",
        "a": "No route named /governance exists under web/app. The pages labeled with the GOVERNANCE eyebrow are /refusals (Refusals) and /skills (Skills), while human approvals live at /approvals and prompt guardrails and posture at /security."
      },
      {
        "q": "What is the difference between a refusal and a rejected approval?",
        "a": "A refusal on /refusals is an automatic block enforced by workspace policy, agent token scopes or permissions without asking a human first. A rejected request on /approvals was sent for human review and a person actively clicked Reject (an optional note explains why). Both are traceable, and approval decisions also appear in /approvals/history."
      },
      {
        "q": "Why is the Scan button greyed out in Prompt Guard?",
        "a": "The Scan button is disabled whenever the prompt textarea is empty. Click Load clean sample or Load injection sample, or paste your own prompt text, and the button becomes clickable. Scanning runs locally in the API/browser flow without logging or storing the text."
      },
      {
        "q": "Why can a non-admin user not see Fleet security posture or skill review buttons?",
        "a": "Those controls are intentionally restricted by role. Fleet security posture shows an admin-only notice to non-admins, and the Skills page shows a read-only banner to non-admins because reviewing, approving, publishing and assigning skill versions are privileged admin decisions."
      },
      {
        "q": "What happens when an approval's expiry passes?",
        "a": "A request given an Expiry (TTL in minutes) automatically moves out of Pending into Expired once its deadline passes. Expired requests cannot be used as fresh approvals and are listed under the Expired filter on /approvals and in Decision history."
      }
    ],
    "relatedSlugs": [
      "approvals-human-in-the-loop",
      "approvals-history-and-export",
      "refusals-why-agents-say-no",
      "security-prompt-guard",
      "skills-create-and-govern"
    ]
  },
  {
    "slug": "knowledge-graph-connections",
    "category": "Knowledge & memory",
    "title": "Explore relationships with the Knowledge graph",
    "audience": "beginner",
    "summary": "Switch to the Relationship graph tab on Knowledge to explore how projects, documents, memories and published skills connect, read node colors and rings, and open documents from nodes.",
    "keywords": [
      "knowledge graph",
      "relationship graph",
      "nodes and edges",
      "/knowledge",
      "in_project edges",
      "knowledge documents",
      "memory links",
      "published skills",
      "Reload graph",
      "Open document",
      "Clear selection",
      "node colors",
      "knowledge relationship",
      "graph connections",
      "project hubs"
    ],
    "readingMinutes": 7,
    "prerequisites": [
      "A running Mission Control web panel and a signed-in user account",
      "At least one project; a few knowledge documents or memories make the graph richer"
    ],
    "routesCovered": [
      "/knowledge",
      "/projects",
      "/memory",
      "/skills"
    ],
    "steps": [
      {
        "title": "Open Knowledge and switch to Relationship graph",
        "body": "Open Knowledge in the left FLEET sidebar (or go to /knowledge). The page header says Search project and global knowledge documents, or explore how docs, memories, projects, and skills connect. By default the Documents tab is active; click the Relationship graph button tab right next to it (a network icon with the label Relationship graph). It is an in-page tab on /knowledge rather than a separate /knowledge/graph address, so the browser URL stays /knowledge while the view switches. The panel then fetches data from the API endpoint GET /api/mc/knowledge-graph. In the graph card header you get the hint Click any node to inspect it and highlight its connections plus a Reload graph button. Use the top-right Refresh button on the page to reload whichever tab is currently active, and click New document any time to add material to the graph.",
        "image": "/guides/knowledge-graph-connections/step-1.webp",
        "imageAlt": "Knowledge page header showing Documents and Relationship graph tabs and New document button",
        "caption": "Click the Relationship graph tab on /knowledge to load nodes and edges from the graph API.",
        "callouts": [],
        "expectedResult": "You should see the Knowledge heading, the Documents and Relationship graph tabs, and after clicking Relationship graph either a node diagram or the No graph nodes empty state."
      },
      {
        "title": "Create documents and choose Project scope for edges",
        "body": "Nodes appear in the graph when underlying workspace items exist. On /knowledge, click New document to open the New knowledge document form shown in this crop. Fill in Title (required) and Body (Markdown) (required, below Tags) and click Save at the bottom of the form (scroll down inside the form to reach it). Project scope controls both visibility and graph placement: leave it on Global (all users) for workspace-wide reference notes, or pick a specific project. The form warns that Global documents are visible to human users only — agent principals only read project-scoped documents for projects they belong to. Add up to 10 comma-separated Tags (40 characters each) to organize the document list. In the graph builder, a project document gets an in_project edge to its project node; a global document (no project_id) is linked to the first visible project in the list when projects exist.",
        "image": "/guides/knowledge-graph-connections/step-2.webp",
        "imageAlt": "New knowledge document form showing Title, Project scope Global dropdown and Tags input",
        "caption": "Assign Project scope when creating documents so the graph can link them to the right project.",
        "callouts": [],
        "expectedResult": "You should see the New knowledge document form with Title, a Project scope selector and Tags field, and saved documents appearing in the Documents list with project or Global badges."
      },
      {
        "title": "Recognize project nodes as inner-ring hubs",
        "body": "Project records from /projects (like Security Hardening, Mobile App 2.0 and Website Launch 2027 in this capture) form the structural hubs of the Relationship graph. The layout helper places project nodes on inner concentric rings around radius 170 on a 1000x620 SVG canvas and colors them sky blue (#38bdf8). Project dots are also drawn slightly larger (radius 11, compared with 7.5 for unselected non-project nodes), making them easy to spot as anchors. The graph takes up to 50 visible projects and orders them deterministically by project ID, so the ring arrangement stays stable between refreshes rather than jumping around each time you open the tab. Every connection line in this version is an in_project edge between a non-project item and one of these project hubs.",
        "image": "/guides/knowledge-graph-connections/step-3.webp",
        "imageAlt": "Projects page with three Active project cards Security Hardening, Mobile App 2.0 and Website Launch 2027",
        "caption": "Projects from /projects become the larger sky-blue nodes on the graph's inner rings.",
        "callouts": [],
        "expectedResult": "You should see your workspace projects listed on /projects and matching sky-blue hub nodes near the center of the Relationship graph."
      },
      {
        "title": "Understand where memory nodes come from",
        "body": "Memory items from Memory (/memory, sidebar FLEET group) appear on outer rings as amber nodes (#fbbf24) with IDs starting mem:. Their short labels come from the first 48 characters of the memory content. Four things affect which memories show up: archived memories are excluded (even if you tick Show archived on the Memory page, the graph query filters archived items out); only the 60 most recently updated live memories are fetched; a memory with a project_id gets an in_project line to that project, while a workspace-wide (global) memory has no project edge and sits as a free outer-ring node; and agent tokens only receive memories from projects they belong to (never global memories). On /memory you can create entries with New memory or narrow by type using All, Preferences, Decisions, Facts and Context to decide which facts belong in agent context.",
        "image": "/guides/knowledge-graph-connections/step-4.webp",
        "imageAlt": "Memory page with All, Preferences, Decisions, Facts, Context tabs, Scope filter and Show archived checkbox",
        "caption": "Live (unarchived) workspace memories become amber memory nodes on the graph.",
        "callouts": [],
        "expectedResult": "You should see the Memory page type tabs and Scope dropdown, and amber memory nodes appearing in the outer rings of the graph for live memories."
      },
      {
        "title": "Know when published skills become nodes",
        "body": "The fourth node type is Skills, drawn in rose (#fb7185) on the outer rings. Only governed skill packages that have at least one published version are included (draft or unpublished packages do not qualify), capped at 40 packages and labeled with the package name. Unlike documents and memories, skills in this version's graph builder are added without in_project edges — so a skill node can sit on an outer ring without project connection lines, and that is expected behavior rather than a broken link. In this capture the Skills registry is still empty (No skill packages yet, with an admin New skill package button and the note that every version is scanned before it can ship), so you should not expect rose skill dots until you publish a skill version. Click Refresh on /skills to check registry state.",
        "image": "/guides/knowledge-graph-connections/step-5.webp",
        "imageAlt": "Skills governance page with New skill package button and complete No skill packages yet empty state",
        "caption": "Only published skill packages become rose nodes; an empty registry contributes zero skill nodes.",
        "callouts": [],
        "expectedResult": "You should see the Skills empty state here and, after publishing skill versions, matching rose skill labels in the graph legend and outer rings."
      },
      {
        "title": "Read the graph data, colors and layout rules",
        "body": "Behind the diagram, GET /api/mc/knowledge-graph returns a JSON object with nodes and edges (the endpoint requires the tasks:read scope). Every node has an id prefixed by kind (project:, doc:, mem: or skill:), a kind string, a label and usually a project_id. Edges reference source and target node IDs with kind in_project (and an edge id of the form edge:<source>-><target>:in_project). The legend above the diagram maps Projects to sky blue, Documents to bright cyan (#3fd8f2), Memories to amber and Skills to rose. Non-project nodes sit on outer rings around radius 250, sorted into clusters by their primary connected project so neighbors of the same project sit near each other. Labels wrap word-safely into at most two short lines so names stay readable, and the whole response is capped at 200 nodes (projects and recent documents are kept first, and edges to dropped nodes are removed).",
        "image": "/guides/knowledge-graph-connections/step-6.webp",
        "imageAlt": "Example knowledge-graph JSON payload with project, doc, mem and skill nodes plus in_project edges",
        "caption": "Graph JSON pairs kind-prefixed node IDs with in_project edges; rings keep projects central.",
        "callouts": [],
        "expectedResult": "You should see four color legend dots above the graph canvas and matching colored nodes positioned on inner and outer concentric rings."
      },
      {
        "title": "Select nodes, follow highlights and open documents",
        "body": "Click any circle in the diagram to select it. Lines touching that node brighten to strong cyan and thicken, while unrelated lines fade into the background so its neighborhood stands out. A detail card below the canvas shows a colored kind dot, the node label, a kind badge, Node ID and (when set) Project. Only document nodes (kind doc) get the Open document button, which switches back to the Documents tab shown here and opens that document in view mode. Click Clear selection (or select another node) to reset the highlight, and Reload graph to fetch fresh graph data after creating documents or memories. If Open document switches tabs without showing the body, clear the All projects filter or Search titles and body… box here — those controls filter the Documents list, not the graph. An empty diagram shows No graph nodes with a hint that projects, documents, memories and published skills will appear here.",
        "image": "/guides/knowledge-graph-connections/step-7.webp",
        "imageAlt": "Documents tab list panel with search and project filter beside the Select a document panel",
        "caption": "Open document on a doc node jumps back to Documents; Clear selection removes graph highlights.",
        "callouts": [],
        "expectedResult": "You should see highlighted edges and a node detail card with Node ID and Clear selection (plus Open document for doc nodes) after clicking a node."
      }
    ],
    "faq": [
      {
        "q": "Is there a separate /knowledge/graph URL I can bookmark?",
        "a": "No page route /knowledge/graph exists under web/app. The graph is a client-side tab inside /knowledge, so bookmark http://localhost:3100/knowledge and click Relationship graph after it loads. The JSON data endpoint behind it is /api/mc/knowledge-graph."
      },
      {
        "q": "Why do my skill nodes have no connection lines?",
        "a": "In the current API graph builder (build_knowledge_graph), only documents and project-scoped memories receive in_project edges to projects. Published skill packages are added as nodes without project edges, so unconnected rose dots on the outer rings are normal in this release."
      },
      {
        "q": "Why is a memory or document missing from the graph?",
        "a": "Check visibility and limits: archived memories never appear; global documents are human-only; agents only see memories and documents for projects they belong to; and the graph caps totals (50 projects, 100 documents, 60 memories, 40 published skills, and 200 nodes overall). Click Reload graph after adding or archiving items."
      },
      {
        "q": "Why don't the search box or project filter narrow the graph?",
        "a": "Search titles and body… and the All projects dropdown live in the Documents tab and only query the document list. The graph loads a single dataset from /api/mc/knowledge-graph and is filtered visually by clicking a node to highlight its connections."
      },
      {
        "q": "What does Open document do on a selected node?",
        "a": "It only appears for document nodes (kind doc). It strips the doc: prefix from the node ID, switches the page back to the Documents tab in view mode and selects that document, so you can read or edit its Markdown right away."
      }
    ],
    "relatedSlugs": [
      "knowledge-docs-and-search",
      "memory-workspace-notes",
      "hybrid-retrieval-ranked-search",
      "configure-projects-and-repos",
      "skills-create-and-govern"
    ]
  },
  {
    "slug": "settings-hub-and-preferences",
    "category": "Connections & models",
    "title": "Configure workspace preferences in Settings",
    "audience": "beginner",
    "summary": "Tour the /settings hub in plain language: instance profile defaults, timezone, local account, feature flags and export, plus when to follow links to Integrations, Provider keys and MCP access.",
    "keywords": [
      "settings",
      "preferences",
      "workspace defaults",
      "instance name",
      "timezone",
      "default model provider",
      "default model ID",
      "save settings",
      "feature flags",
      "export workspace",
      "integrations",
      "provider keys",
      "MCP access",
      "BYOK keys",
      "local account"
    ],
    "readingMinutes": 7,
    "prerequisites": [
      "A running Mission Control web panel and a signed-in user session",
      "Admin role for workspace export, member management and changing instance-wide defaults"
    ],
    "routesCovered": [
      "/settings",
      "/settings/integrations",
      "/settings/providers",
      "/settings/mcp",
      "/settings/coordinator-integrations",
      "/docs",
      "/docs/reference"
    ],
    "steps": [
      {
        "title": "Open Settings and know what to click first",
        "body": "Click Settings in the SYSTEM group of the left sidebar (or open /settings). The subtitle promises Instance profile, defaults and session details, and adds: Everything here is stored on this installation — these preferences live in your local database, not in an external cloud service. For a first visit, the safest order is: 1) optionally rename Instance name so you recognize this installation, 2) leave model defaults and feature flags untouched until you need them, and 3) click Save settings. At the top right, Reload re-fetches settings from the server (which also resets any unsaved form edits to the saved values). Export workspace appears for admin users only and downloads a JSON snapshot named like flightplan-mission-control-<timestamp>.json; the page explicitly notes that credentials and connector secrets are excluded from the export.",
        "image": "/guides/settings-hub-and-preferences/step-1.webp",
        "imageAlt": "Settings page header with CONFIGURATION eyebrow, Settings title and Export workspace and Reload buttons",
        "caption": "The Settings header offers Export workspace (admins) and Reload above the preference cards.",
        "callouts": [],
        "expectedResult": "You should see the Settings heading, Export workspace (if you are an admin) and Reload buttons above the Instance profile and Local account cards on /settings."
      },
      {
        "title": "Set Instance profile defaults and save them",
        "body": "This card sets workspace-wide defaults used as the default model binding for new agents. Instance name is the one required field (up to 120 characters); saving with an empty name shows An instance name is required. Default model provider (optional) accepts names such as flightplan, local_models or ollama, and Default model ID (optional) is used when an agent does not specify its own model. Leave both model fields alone (or blank — blank optional fields are saved as empty values rather than bogus strings) unless you already know which provider and model ID your agents should fall back to. Timezone expects an IANA name such as UTC or Europe/Amsterdam. Reset does NOT wipe settings to factory defaults — it simply discards your unsaved edits and restores the values currently saved on the server. Click Save settings to store the form; a green Settings saved. confirmation appears briefly (about four seconds). Feature flags further down the page have their own Save feature flags button and are not saved by this form.",
        "image": "/guides/settings-hub-and-preferences/step-2.webp",
        "imageAlt": "Complete Instance profile card with Instance name, model defaults, Timezone and Save settings button",
        "caption": "Save settings persists the Instance profile form; Reset only discards unsaved edits.",
        "callouts": [],
        "expectedResult": "You should see all four Instance profile fields with Reset and Save settings buttons at the bottom right, and a Settings saved. banner after a successful save."
      },
      {
        "title": "Check Local account and the API connection",
        "body": "On the right column of /settings (both complete cards shown here), Local account confirms who the browser is signed in as: avatar initials, display name, email address, Role badge (Admin here) and User ID. Its session note explains that sessions use a bearer token kept in this browser's local storage under fmc_token, and signing out removes it from this device. Click Sign out on shared machines when you are done. Directly below it, the API connection card shows the exact API base URL the web panel calls (http://127.0.0.1:4210 on this capture instance; with default make dev it is http://localhost:4100). It also notes the endpoint is overridden at build time with NEXT_PUBLIC_API_URL and requests use Authorization: Bearer tokens. Leave the endpoint alone unless you rebuilt the web app to target a different API — it is not a runtime form field.",
        "image": "/guides/settings-hub-and-preferences/step-3.webp",
        "imageAlt": "Complete Local account card with Admin badge and Sign out button above the full API connection card",
        "caption": "Local account manages the browser token; API connection shows the backend URL requests are sent to.",
        "callouts": [],
        "expectedResult": "You should see your email, Role badge and Sign out button inside Local account and the API base URL inside the API connection card below it."
      },
      {
        "title": "Follow Related configuration links and the Documentation hub",
        "body": "Further down /settings, the Related configuration card links to four destinations. Integrations goes to /settings/integrations for model routing, local models, artifact storage and hosting. MCP access goes to /settings/mcp for MCP endpoints, tools and tokens. ChatGPT Secure MCP Tunnel goes to /settings/coordinator-integrations for a private coordinator without a public inbound port. Documentation goes to /docs, now the illustrated how-to guides hub: eyebrow Docs & guides, heading Learn Mission Control one step at a time, links First-time setup → (/setup), Reference manual (/docs/reference), Install with Docker Compose and Set up the FlightPlan Assistant, plus a searchable how-to guides library (What do you want to do?) with category and level filters. The reference manual lives at /docs/reference via the Reference manual link. Captured here is that /docs/reference header — FlightPlan Mission Control guide with Configure integrations (/settings/integrations), MCP settings (/settings/mcp) and Enroll an agent (/agents) pills above an ON THIS PAGE index.",
        "image": "/guides/settings-hub-and-preferences/step-4.webp",
        "imageAlt": "Reference manual header at /docs/reference with FlightPlan Mission Control guide title and Configure integrations, MCP settings, Enroll an agent pills",
        "caption": "Documentation opens the /docs guides hub; its Reference manual link opens /docs/reference, shown here.",
        "callouts": [],
        "expectedResult": "You should land on /docs with the Learn Mission Control one step at a time guides hub and a Reference manual link; clicking Reference manual opens /docs/reference (shown here) with the FlightPlan Mission Control guide heading and Configure integrations, MCP settings and Enroll an agent links."
      },
      {
        "title": "Visit Integrations and leave optional services off by default",
        "body": "Click Integrations in Related configuration (or the Integrations item under SYSTEM in the sidebar) to open /settings/integrations. The page states its philosophy right in the subtitle: Everything here is optional — Mission Control runs fully locally without any external account. You can see that reflected in the 'Local only: no external services required' status pill and the summary 0 of 5 enabled · 0 connected. If your goal is local-only agents and local storage, you can leave this page exactly as it is — 0 enabled is a healthy default, not an unfinished setup step. The page links to Setup guide (both in the header and on connector cards such as FlightPlan account & model routing) when you want model routing, artifact storage or hosting options, and Refresh re-checks connector status after you change server-side configuration. Avoid enabling a connector before you know which service it talks to.",
        "image": "/guides/settings-hub-and-preferences/step-5.webp",
        "imageAlt": "Integrations settings page with Setup guide, Refresh, Local only: no external services required pill and FlightPlan connector card",
        "caption": "Integrations are opt-in: local-only defaults need no external accounts or connectors.",
        "callouts": [],
        "expectedResult": "You should see the Integrations heading, Setup guide and Refresh buttons, and the local-only summary showing how many optional connectors are enabled and connected."
      },
      {
        "title": "Add model credentials on Provider keys (BYOK)",
        "body": "For named model credentials, click Providers in the sidebar (or open /settings/providers). Provider keys holds named bring-your-own-key credentials that your workspace and project model policies can reference — this is where secret keys belong, rather than typing secrets into the Default model provider text box on /settings. The shield banner states the security guarantees plainly: keys are stored locally in your Mission Control database, are never returned by list APIs, and only the last 4 characters are shown after saving. Use Refresh to reload the list. In the Add provider credential profile card (whose body continues below this crop), give the key a memorable label (the card suggests examples like OpenAI — production or Ollama workstation) and fill in the provider and key fields, then click Save profile to create it. Leave existing profiles alone unless rotating a key, and prefer referring to profiles by name in model policies so you never have to paste keys repeatedly.",
        "image": "/guides/settings-hub-and-preferences/step-6.webp",
        "imageAlt": "Provider keys page showing local storage banner and Add provider credential profile card header",
        "caption": "BYOK keys are stored locally with last-4-only display; create named profiles and Save profile.",
        "callouts": [],
        "expectedResult": "You should see the Provider keys heading, the security banner about local storage and last-4 display, and the Add provider credential profile form."
      },
      {
        "title": "Review MCP access before connecting external clients",
        "body": "The MCP access link from Related configuration (or MCP access under SYSTEM in the sidebar) opens /settings/mcp. It exposes a scoped, bearer-protected JSON-RPC 2.0 endpoint so MCP clients can inspect the fleet, read and update authorized tasks, route messages and request approvals. Both cards are shown here in full. The Endpoint card on the left starts with Streamable JSON-RPC 2.0 over HTTP POST and displays the JSON-RPC endpoint URL with a 'Copy URL' button, Method (POST), Auth header and Protocol details, plus a 'Copy curl' button under Call it directly and a 'Copy command' button under Stdio proxy for MCP clients. On the right, Test the endpoint sends a real JSON-RPC tools/list call using your current session token — click its 'Run tools/list' button near the top of the card to verify connectivity safely without changing any data. Use Docs for protocol notes and Refresh to reload page info. Keep bearer tokens out of shared tickets.",
        "image": "/guides/settings-hub-and-preferences/step-7.webp",
        "imageAlt": "MCP access header with Docs and Refresh above the complete Endpoint card (URL, Copy URL, Copy curl, Copy command) and Test the endpoint card with Run tools/list",
        "caption": "Both MCP cards in full: endpoint URL with Copy URL, Copy curl and Copy command, plus the complete Run tools/list button.",
        "callouts": [],
        "expectedResult": "You should see the MCP access heading, Docs and Refresh buttons, and both complete cards: the Endpoint card with its JSON-RPC endpoint URL and Copy URL, Copy curl and Copy command buttons, and Test the endpoint with the full Run tools/list button inside the test card."
      }
    ],
    "faq": [
      {
        "q": "How do I invite teammates without sharing my admin login?",
        "a": "Scroll to the bottom of /settings to the admin-only Members & access card (below the fold in the step screenshots). Fill in Name, Role (member or admin), Email and a Temporary password of at least 8 characters, then click Create account. The Existing accounts list on the right shows current users with their role badges."
      },
      {
        "q": "How do feature flags work on /settings, and why is Save feature flags separate?",
        "a": "Feature flags live in their own card below Instance profile. Boolean flags appear as checkboxes with a Save feature flags button — the Instance profile Save settings button does not store them. Non-boolean values are managed by the API and shown read-only, and when an instance exposes no toggles the card displays No feature flags exposed with a note that integrations are configured on their own pages. Leave feature flags at their defaults unless you know a capability you need."
      },
      {
        "q": "Does Export workspace include my provider API keys or passwords?",
        "a": "No. The export handler in settings downloads a JSON file and confirms on screen that credentials and connector secrets were excluded. Provider secrets themselves are never returned by list APIs either — only their last 4 characters are shown after saving."
      },
      {
        "q": "I changed Default model provider — why do existing agents still use their old model?",
        "a": "The Instance profile card sets the default model binding for new agents and fallback fields used when an agent does not specify its own model. Existing agents that already have an explicit model binding keep their own setting; check an individual agent's binding on its detail page."
      },
      {
        "q": "What does Reset on the Instance profile form actually reset?",
        "a": "Reset only re-applies the last saved settings to the form, discarding edits you have not saved yet. It does not factory-reset your instance or undo values you already saved to the database."
      }
    ],
    "relatedSlugs": [
      "models-settings-defaults",
      "provider-profiles-byok",
      "integrations-hub-models-storage-hosting",
      "mcp-server-access-and-tokens",
      "alert-rules-and-webhooks"
    ]
  },
  {
    "slug": "connect-flightplan-assistant-token",
    "category": "FlightPlan assistant",
    "title": "Connect the FlightPlan Assistant to your account (request a token)",
    "audience": "beginner",
    "summary": "Connect your self-hosted Mission Control server to FlightPlan models by requesting an sk-pr-... API key, verifying and saving it in the FlightPlan AI bubble, and confirming the Connected badge.",
    "keywords": [
      "FlightPlan Assistant",
      "FlightPlan AI",
      "assistant token",
      "FlightPlan API key",
      "sk-pr-",
      "Request a token from FlightPlan",
      "Verify and save",
      "connect assistant",
      "self-hosted Mission Control",
      "deepseek-v4.1-flash",
      "token verification",
      "local token storage",
      "Connected badge"
    ],
    "readingMinutes": 5,
    "prerequisites": [
      "A running self-hosted Mission Control instance with a signed-in user account",
      "A FlightPlan account (or a minute to create one) that you can sign in to",
      "A browser that can open a new tab for flightplan.ai/keys (or use the fallback link in the panel)"
    ],
    "routesCovered": [
      "/board"
    ],
    "steps": [
      {
        "title": "Open the FlightPlan AI launcher at the bottom-right",
        "body": "Sign in to your self-hosted Mission Control server and look at the bottom-right corner of the screen — for example on the task board at /board shown here. You will see a rounded accent button labeled FlightPlan AI with a small sparkle icon (its accessible label is Open FlightPlan Assistant). Click it once to open the 400px-wide chat bubble. The first time you open it with no token saved on this server, it opens directly in the settings view and shows an amber Not connected badge under the FlightPlan Assistant heading. The bubble stays mounted as you click around Mission Control pages, so your open panel and draft follow you from route to route. Press Escape or click the close X button (labeled Close FlightPlan Assistant) whenever you want to tuck it away.",
        "image": "/guides/connect-flightplan-assistant-token/step-1.webp",
        "imageAlt": "Task board at /board with the accent FlightPlan AI launcher button in the bottom-right corner",
        "caption": "The FlightPlan AI pill sits at the bottom-right corner of every Mission Control page.",
        "callouts": [
          "1: Click the FlightPlan AI pill at bottom-right to open the assistant panel."
        ],
        "expectedResult": "You should see the FlightPlan Assistant dialog open above the bottom-right corner, with a Not connected badge and settings fields visible."
      },
      {
        "title": "Review the Request FlightPlan token settings tab",
        "body": "If the panel opened in chat view instead, click the sliders icon in the top-right header (its label is Assistant settings) to switch to settings, then use Back to chat whenever you want to return to the conversation. The settings view has two tabs: Request FlightPlan token (already selected here) and BYOK token, which is for bringing a third-party provider key instead. On the Request FlightPlan token tab, check the Model field: it comes prefilled with deepseek/deepseek-v4.1-flash-1214, and leaving that default works out of the box for FlightPlan. Below it is the FlightPlan API key password box (placeholder sk-pr-...) and the Verify and save button. Read the small note at the bottom too: tokens are verified and stored only on this local Mission Control server and never shown again in full.",
        "image": "/guides/connect-flightplan-assistant-token/step-2.webp",
        "imageAlt": "FlightPlan Assistant settings panel on the Request FlightPlan token tab showing Model and FlightPlan API key fields",
        "caption": "The Request FlightPlan token tab shows the default model, key field, and local-only storage note.",
        "callouts": [
          "1: Model is prefilled with deepseek/deepseek-v4.1-flash-1214; keep it or enter another supported model.",
          "2: FlightPlan API key field — your pasted key is masked as a password while you type."
        ],
        "expectedResult": "You should see the Request FlightPlan token tab selected with the default model, an empty FlightPlan API key field, and Verify and save."
      },
      {
        "title": "Request a token and create your API key on FlightPlan",
        "body": "Click the Request a token from FlightPlan button. Your local backend answers this request without calling the internet — it simply returns a token link pointing to https://flightplan.ai/keys plus onboarding instructions — and your browser opens https://flightplan.ai/keys in a new tab. If a pop-up blocker stops the new tab, click the Open FlightPlan token page link that appears right underneath the button. Follow the three numbered instructions shown in the panel: first sign in to FlightPlan in that tab (create an account first if needed). Next click Create API key on the FlightPlan page, name the key Self-hosted Mission Control, and set a monthly spend limit so usage stays capped. Finally copy the sk-pr-... key — FlightPlan displays the full key only once, so copy it before closing or refreshing that page — and keep this assistant panel open so you can paste the key right away.",
        "image": "/guides/connect-flightplan-assistant-token/step-3.webp",
        "imageAlt": "Assistant panel after clicking Request a token showing the Open FlightPlan token page link and three numbered steps",
        "caption": "Clicking Request a token reveals the fallback link and the three numbered onboarding steps.",
        "callouts": [
          "1: Request a token from FlightPlan opens flightplan.ai/keys in a new browser tab.",
          "2: Open FlightPlan token page is a clickable fallback if the new tab was blocked."
        ],
        "expectedResult": "You should see a new browser tab at https://flightplan.ai/keys and the numbered instruction box inside the assistant settings panel."
      },
      {
        "title": "Paste your key, click Verify and save, and confirm Connected",
        "body": "Paste your copied sk-pr-... key into the FlightPlan API key box and click Verify and save (it shows Verifying… while it works). Before saving anything, your local server tests the key by calling GET https://flightplan.ai/v1/models with your key as a bearer token. Only if that check returns a success response does it store the token in the local server database for your user account. On success the panel switches straight back to chat view, shows a green Connected badge with the model name, and displays Token verified. FlightPlan Assistant is connected. If verification fails (for example a mistyped or revoked key), you get an error banner and your typed key and model stay untouched so you can correct and retry — a failed attempt never overwrites a working saved token. Reopen Assistant settings later to see the Connected token card, which shows Mode flightplan_token and a masked preview (prefix plus last four characters), never the full key, plus a Disconnect token button if you ever want to remove it.",
        "image": "/guides/connect-flightplan-assistant-token/step-4.webp",
        "imageAlt": "FlightPlan Assistant chat view with a Connected badge, default model label, and Token verified confirmation message",
        "caption": "After verification succeeds, the panel returns to chat with the Connected badge and confirmation notice.",
        "callouts": [
          "1: The header badge switches from Not connected to Connected, with the active model listed below it.",
          "2: Confirmation notice: Token verified. FlightPlan Assistant is connected."
        ],
        "expectedResult": "You should see the Connected badge, the model name deepseek/deepseek-v4.1-flash-1214, and Token verified. FlightPlan Assistant is connected."
      },
      {
        "title": "Send your first message and check what the assistant can do",
        "body": "With a Connected badge showing, you can click one of the starter chips — such as What tasks are open right now?, Summarize my projects and agents, or Help me create a task — or type your own prompt into the message box and press Enter (Shift+Enter adds a new line, up to 4,000 characters). The screenshot shows a real FlightPlan-token reply: the assistant called list_projects on this local server, returned a clean Markdown bullet list of project names, and displayed a small Listed 3 projects tool pill underneath. In the backend code the assistant has read tools (get_overview, list_projects, list_tasks, list_agents, list_approvals, list_schedules, search_knowledge) and three safe write tools (create_project, create_task, and update_task_status limited to queued, in_progress, blocked, review, or done). Tool calls run under your own login permissions. It deliberately will not delete projects or tasks, mint agent tokens, or change billing — for those it directs you to the dedicated Mission Control pages.",
        "image": "/guides/connect-flightplan-assistant-token/step-5.webp",
        "imageAlt": "Connected FlightPlan Assistant reply listing three local projects in Markdown bullets with a Listed 3 projects tool pill",
        "caption": "A live reply powered by your FlightPlan token, complete with a tool-action pill showing what it ran.",
        "callouts": [
          "1: Action pill — the assistant called list_projects locally and reported how many projects it found."
        ],
        "expectedResult": "You should see your question bubble, a Markdown reply from the assistant about your local workspace, and tool-action pills when it used tools."
      }
    ],
    "faq": [
      {
        "q": "Where is my FlightPlan API key stored, and can anyone see it again?",
        "a": "Your local server stores the token in its own local database against your user ID. It only leaves that server in Authorization headers to the FlightPlan model endpoint (https://flightplan.ai/v1) during verification and chat. API responses never return the full secret — settings responses and the Connected token card only show a masked preview made from the first 7 characters and the last 4 characters."
      },
      {
        "q": "What should I do if I see Token verification failed?",
        "a": "Check that you copied the complete sk-pr-... key from flightplan.ai/keys without extra spaces and that the key was not revoked. Make sure the server hosting Mission Control can reach flightplan.ai over HTTPS; a network timeout or unreachable endpoint shows Could not reach the model endpoint to verify token. Because verification runs before saving, a bad attempt never wipes out a previously saved working token."
      },
      {
        "q": "What happens if I try to chat before connecting a token?",
        "a": "The chat endpoint returns a 409 status with Assistant token not configured. Connect FlightPlan or add a BYOK token first. The panel automatically jumps to settings with a banner telling you to connect a token, and keeps your typed message waiting in the composer draft so you can send it once connected."
      },
      {
        "q": "How do I disconnect or switch to a different token later?",
        "a": "Open FlightPlan AI, click Assistant settings, and use the Connected token card. Click Disconnect token to delete the stored row for your user on this server (you will see Token disconnected from this server.), or simply paste a new key and click Verify and save to replace it after the new key passes verification."
      },
      {
        "q": "Can I use my own OpenAI-compatible provider key instead of a FlightPlan key?",
        "a": "Yes. Switch to the BYOK token tab in the same settings panel, where presets are available for DeepSeek (https://api.deepseek.com/v1, deepseek-chat), OpenAI (https://api.openai.com/v1, gpt-4o-mini), and Custom / Ollama (default http://127.0.0.1:11434/v1, model name required). BYOK keys go through the same local verification-and-save flow."
      }
    ],
    "relatedSlugs": [
      "use-byok-token-assistant",
      "chat-with-selfhosted-assistant",
      "models-settings-defaults",
      "provider-profiles-byok",
      "budgets-and-spend-caps"
    ]
  },
  {
    "slug": "use-byok-token-assistant",
    "category": "FlightPlan assistant",
    "title": "Use your own BYOK token or local Ollama endpoint with the Assistant",
    "audience": "beginner",
    "summary": "Connect the self-hosted FlightPlan Assistant with a BYOK provider API key (DeepSeek, OpenAI, or a custom local Ollama endpoint) instead of a FlightPlan token, verify it, chat with local tools, and disconnect it later.",
    "keywords": [
      "BYOK",
      "BYOK token",
      "bring your own key",
      "FlightPlan Assistant",
      "OpenAI compatible",
      "Ollama",
      "local LLM",
      "Custom / Ollama",
      "deepseek-chat",
      "gpt-4o-mini",
      "11434",
      "Base URL",
      "Provider API key",
      "Save BYOK token",
      "Disconnect token",
      "self-hosted assistant",
      "local model endpoint"
    ],
    "readingMinutes": 6,
    "prerequisites": [
      "A self-hosted Mission Control instance you can sign in to with your human user account",
      "A DeepSeek or OpenAI API key, or a local Ollama server with an OpenAI-compatible /v1 endpoint reachable from the Mission Control server",
      "If using Custom / Ollama, the exact model tag already pulled on that Ollama server (for example llama3.1)"
    ],
    "routesCovered": [
      "/board"
    ],
    "steps": [
      {
        "title": "Open the FlightPlan AI launcher bubble",
        "body": "Look at the bottom-right corner of any Mission Control page, such as the board, for the rounded FlightPlan AI pill button with the sparkle icon (its accessible label is \"Open FlightPlan Assistant\"). Click it to open the 400px assistant dialog titled \"FlightPlan Assistant\". The first time you open it without a saved connection, it automatically switches to the settings view and shows an amber \"Not connected\" badge so you can add a token right away. You can close the panel with the X button in its header (aria-label \"Close FlightPlan Assistant\") or by pressing Escape; your place is kept while you move between pages.",
        "image": "/guides/use-byok-token-assistant/step-1.webp",
        "imageAlt": "Close-up of the bottom-right area of a board page showing the rounded FlightPlan AI launcher button.",
        "caption": "The FlightPlan AI bubble sits in the bottom-right corner of Mission Control pages like /board.",
        "callouts": [],
        "expectedResult": "You should see the FlightPlan Assistant dialog open with either the chat view or the settings view with a Not connected badge."
      },
      {
        "title": "Open Assistant settings and switch to BYOK token",
        "body": "If you are in the chat view, click the sliders icon in the top-right of the panel header (aria-label \"Assistant settings\"). Under the Back to chat link you will see two tabs in the \"Token connection method\" group: \"Request FlightPlan token\" and \"BYOK token\". Click \"BYOK token\" to bring your own OpenAI-compatible provider key or point the assistant at a local model server. The screenshot shows that BYOK token tab selected, with the amber Not connected badge above it and the Provider preset buttons, Base URL, Model, and Provider API key fields ready to fill in (the Request FlightPlan token tab next to it is for a FlightPlan sk-pr-... key instead). Notice the privacy note at the bottom: tokens are verified and stored only on this local Mission Control server and never shown again in full.",
        "image": "/guides/use-byok-token-assistant/step-2.webp",
        "imageAlt": "FlightPlan Assistant settings on the BYOK token tab with preset buttons and Base URL, Model, and API key fields.",
        "caption": "The BYOK token tab selected in settings, showing Provider preset buttons and the BYOK form fields.",
        "callouts": [],
        "expectedResult": "You should see the BYOK token form with Provider preset buttons, Base URL, Model, and Provider API key fields."
      },
      {
        "title": "Pick a provider preset and fill in the three fields",
        "body": "Under \"Provider preset\", choose one of the three buttons — clicking a preset fills Base URL and Model for you, and you can still edit them by hand:\n- DeepSeek (selected by default): Base URL https://api.deepseek.com/v1 and Model deepseek-chat.\n- OpenAI: Base URL https://api.openai.com/v1 and Model gpt-4o-mini.\n- Custom / Ollama: sets Base URL to http://127.0.0.1:11434/v1 and leaves Model blank with placeholder llama3.1. Type the exact model tag your local Ollama has pulled — Model is required for the custom provider. That 127.0.0.1 address is resolved from the Mission Control server, so it works when Ollama runs on the same machine; otherwise enter the reachable http:// or https:// address of your server (never embed user:pass@ credentials in the URL).\nFinally paste your key into the password field labeled \"Provider API key\" (placeholder \"Paste your provider API key\"). For a local Ollama endpoint that does not check keys, enter any placeholder key of at least 8 characters, since the backend requires a token of 8 characters or more.",
        "image": "/guides/use-byok-token-assistant/step-3.webp",
        "imageAlt": "BYOK token tab with DeepSeek, OpenAI, Custom / Ollama presets and base URL, model and API key inputs.",
        "caption": "The BYOK token tab with the DeepSeek preset selected and Base URL and Model pre-filled.",
        "callouts": [],
        "expectedResult": "You should see your chosen Base URL and Model filled in and dots appearing in the Provider API key password field."
      },
      {
        "title": "Save the token and understand verification",
        "body": "Click \"Save BYOK token\" (it changes to \"Verifying…\" while working). Before saving anything, the backend checks the URL format and calls GET <base_url>/models with your key as a Bearer token and a 10-second timeout. Only a 2xx response saves the key for your user in local SQLite. On success the panel returns to chat, shows a cyan \"Connected\" badge with your BYOK model name next to it (local-test-model in the screenshot), and displays the notice \"BYOK token verified. FlightPlan Assistant is connected.\" above the starter chips.\nIf verification fails, you stay on the settings form and your typed key, Base URL, and Model are left untouched so you can fix and retry — a previously saved working connection is never overwritten. A rejected key returns \"Token verification failed. Check your token and base URL.\", while a timeout or unreachable server returns \"Could not reach the model endpoint to verify token.\".",
        "image": "/guides/use-byok-token-assistant/step-4.webp",
        "imageAlt": "Connected BYOK assistant chat view with Connected badge, local-test-model label, and BYOK verification success notice.",
        "caption": "A verified BYOK connection: the chat view shows Connected, local-test-model, and the BYOK success notice.",
        "callouts": [],
        "expectedResult": "You should see the chat view with a Connected badge, your BYOK model name, and the notice BYOK token verified. FlightPlan Assistant is connected."
      },
      {
        "title": "Chat with your BYOK model and local Mission Control tools",
        "body": "Type a question in the composer (\"Ask about projects, tasks, agents...\") or click a starter chip such as \"Summarize my projects and agents\". Press Enter to send and Shift+Enter for a new line (messages are capped at 4,000 characters, and up to 20 recent messages are sent as history). The screenshot shows a real BYOK reply: your selected model called list_projects on this server and answered with clean bullets, with a small action pill underneath showing the tool result.\nThe assistant can use ten local tools, and no others: read-only tools get_overview, list_projects, list_tasks, list_agents, list_approvals, list_schedules, and search_knowledge, plus safe writes create_project, create_task, and update_task_status (only queued, in_progress, blocked, review, or done). Tool calls run against your local server with your own user permissions, up to 4 tool rounds per turn. Destructive actions like deleting projects or tasks, minting agent tokens, or changing billing are refused by design. If a chat call fails, click Retry in the error banner — your text is put back in the composer.",
        "image": "/guides/use-byok-token-assistant/step-5.webp",
        "imageAlt": "BYOK assistant reply in chat with formatted project bullets and a list_projects tool action pill.",
        "caption": "A real BYOK chat reply after calling list_projects against the local self-hosted projects list.",
        "callouts": [],
        "expectedResult": "You should see Thinking… while the model runs and then a Markdown reply with optional tool action pills below it."
      },
      {
        "title": "Disconnect or switch tokens later",
        "body": "To remove a saved key, click the settings sliders icon (\"Assistant settings\") and look at the \"Connected token\" card near the top of the settings view. It shows Mode (byok for your own key, or flightplan_token for a FlightPlan key), Model, and a masked Token value (token_preview) built from only the first 7 characters and last 4 characters — never the full secret. Click \"Disconnect token\" (it shows \"Disconnecting…\") to delete that row from the server's local database.\nYou will see the notice \"Token disconnected from this server.\" right in settings, and the header badge returns to amber \"Not connected\", exactly as shown in the screenshot above the BYOK token form. From settings you can also switch methods at any time using the two tabs — paste a FlightPlan sk-pr-... key under \"Request FlightPlan token\" and click \"Verify and save\" whenever you want to switch back.",
        "image": "/guides/use-byok-token-assistant/step-6.webp",
        "imageAlt": "Assistant settings after disconnecting, showing Token disconnected notice, Not connected badge, and BYOK token form.",
        "caption": "After clicking Disconnect token, the disconnect notice and Not connected badge appear above the BYOK form.",
        "callouts": [],
        "expectedResult": "You should see the Token disconnected from this server notice and the amber Not connected badge after disconnecting."
      }
    ],
    "faq": [
      {
        "q": "Why does saving my BYOK token call the /models endpoint?",
        "a": "The server sends GET <base_url>/models with your Bearer key (10-second timeout) to confirm the key and Base URL actually work before writing anything to local SQLite. That way a typo never overwrites a connection that already works."
      },
      {
        "q": "What model and URL do I use for a local Ollama server?",
        "a": "Choose the Custom / Ollama preset, keep Base URL as http://127.0.0.1:11434/v1 when Ollama runs on the same machine as the Mission Control server, and enter your exact pulled model tag (such as llama3.1) in Model. Model is required for the custom preset."
      },
      {
        "q": "Can the Assistant delete tasks or create agent tokens with my BYOK key?",
        "a": "No. Only ten local tools are exposed: seven read tools (overview, projects, tasks, agents, approvals, schedules, knowledge search) and three safe writes (create_project, create_task, update_task_status). Deletes, agent-token minting, and spend or billing changes are not available as tools."
      },
      {
        "q": "Is my provider API key ever sent back to the browser after saving?",
        "a": "No. Settings responses only return a token_preview like the first 7 characters plus ... and the last 4 characters. Full keys are never echoed in API responses or logs, and the key field clears from the form after a successful save."
      }
    ],
    "relatedSlugs": [
      "connect-flightplan-assistant-token",
      "chat-with-selfhosted-assistant",
      "provider-profiles-byok",
      "models-settings-defaults"
    ]
  },
  {
    "slug": "chat-with-selfhosted-assistant",
    "category": "FlightPlan assistant",
    "title": "Chat with your self-hosted Mission Control assistant and get things done",
    "audience": "beginner",
    "summary": "Learn everyday chat with the self-hosted FlightPlan Assistant: starter prompts, asking about projects, tasks, agents and approvals, reading tool action pills, safe actions, keyboard shortcuts, and fixing token errors.",
    "keywords": [
      "FlightPlan Assistant",
      "FlightPlan AI launcher",
      "self-hosted assistant",
      "chat with Mission Control",
      "assistant starter chips",
      "assistant tool action pills",
      "create a task in chat",
      "update task status chat",
      "ask about open tasks",
      "assistant approvals summary",
      "FlightPlan API token",
      "BYOK assistant setup",
      "Ollama local assistant",
      "Enter to send Shift+Enter",
      "Escape close assistant",
      "HTTP 409 assistant token",
      "assistant not connected",
      "Thinking indicator",
      "Disconnect token",
      "local SQLite token storage"
    ],
    "readingMinutes": 5,
    "prerequisites": [
      "A running self-hosted FlightPlan Mission Control instance you can open in your browser.",
      "A signed-in Mission Control user account (the assistant uses your permissions).",
      "For connecting a model: a FlightPlan API key (sk-pr-...), a provider key, or a local OpenAI-compatible endpoint."
    ],
    "routesCovered": [
      "/board"
    ],
    "steps": [
      {
        "title": "Open the panel from the FlightPlan AI launcher",
        "body": "Click the floating FlightPlan AI button in the bottom-right corner of Mission Control (for example, here on the /board page) to open the FlightPlan Assistant dialog. On the first open with no saved token, the panel opens straight into Settings; once a token is configured, it opens into chat. Press Escape or click the X button labeled Close FlightPlan Assistant to hide the dialog. The widget stays mounted in the app shell as you move between pages, so closing it this way keeps your current chat messages on screen when you reopen it.",
        "image": "/guides/chat-with-selfhosted-assistant/step-1.webp",
        "imageAlt": "Board page with the FlightPlan AI launcher button highlighted in the bottom-right corner",
        "caption": "The FlightPlan AI launcher floats at the bottom right across Mission Control pages such as /board.",
        "callouts": [
          "1: Click the FlightPlan AI launcher in the bottom-right corner to open the assistant panel."
        ],
        "expectedResult": "You should see the 400x600 FlightPlan Assistant dialog with a header, status badge, and either chat or settings view."
      },
      {
        "title": "Know what happens when no token is connected yet",
        "body": "The header badge shows Not connected until you save a verified token. If you send a chat message before connecting one, the local server returns HTTP 409 with the detail 'Assistant token not configured. Connect FlightPlan or add a BYOK token first.' Instead of losing your text, the widget opens Settings, shows a banner explaining that your message draft is saved in the composer, and lets you connect on either the Request FlightPlan token tab or the BYOK token tab. Click Request a token from FlightPlan to open the token page and see numbered instructions, paste your sk-pr-... key under FlightPlan API key, and click Verify and save. The server first checks the token against <base_url>/models (default https://flightplan.ai/v1, model deepseek/deepseek-v4.1-flash-1214) before storing it in the local SQLite database.",
        "image": "/guides/chat-with-selfhosted-assistant/step-2.webp",
        "imageAlt": "Assistant settings on the Request FlightPlan token tab with model and API key fields",
        "caption": "Settings offers Request FlightPlan token and BYOK token tabs, model input, and Verify and save.",
        "callouts": [],
        "expectedResult": "You should see Verify and save switch to a Connected badge once the token passes verification against /models."
      },
      {
        "title": "Start a conversation with a starter chip or your own question",
        "body": "Back in chat view, a configured panel shows a Connected badge beside the active model name and greets you with 'Hi, I'm your FlightPlan Assistant.' When the conversation is empty, four clickable starter chips appear: 'What tasks are open right now?', 'Summarize my projects and agents', 'Help me create a task', and 'What approvals need review?'. Click any chip to send it immediately, or type your own question in the box labeled 'Ask about projects, tasks, agents...'. Press Enter to send and Shift+Enter to add a new line inside the message. Messages can be up to 4,000 characters, and the widget sends up to the last 20 chat messages along with your new message as context.",
        "image": "/guides/chat-with-selfhosted-assistant/step-3.webp",
        "imageAlt": "Connected FlightPlan Assistant chat view showing starter chips and message composer",
        "caption": "Connected state with starter suggestion chips and the message composer at the bottom.",
        "callouts": [],
        "expectedResult": "You should see your question appear in a right-aligned bubble and a Thinking… indicator with a spinner below it."
      },
      {
        "title": "Watch Thinking… and inspect tool action pills",
        "body": "Asking for a Markdown list of local project names produces a bulleted answer with bold project names like the one shown here. While the model is working on a reply, a 'Thinking…' status line with a spinning icon appears below the messages. The backend talks to your configured model's /chat/completions endpoint and runs up to 4 tool-call rounds per turn before returning a final answer. Under an assistant reply, look for small rounded tool action pills: a teal dot and summary such as the 'Listed 3 projects' pill in this screenshot, or 'Fetched workspace overview', mean the local tool succeeded, while an amber dot marks a tool call that returned an error. Because the assistant is instructed to call tools rather than invent data, these pills show you exactly which real workspace reads or writes happened.",
        "image": "/guides/chat-with-selfhosted-assistant/step-4.webp",
        "imageAlt": "Assistant markdown reply with formatted bullet list about local projects and tool action pills",
        "caption": "A real reply with bullet points and tool action pills summarizing what ran locally.",
        "callouts": [],
        "expectedResult": "You should see a Markdown-formatted reply with tool action pills showing status dots and short summaries."
      },
      {
        "title": "Ask follow-ups, format requests, and use safe write tools",
        "body": "In this screenshot the model label beside Connected is local-test-model, showing that replies can come from a custom local model too. Consecutive questions each produce their own 'Listed 3 projects' pill and clean Markdown: headings (such as 'Suggested next step'), bullet and numbered lists, bold labels, inline code, links, and fenced code blocks with a Copy button. The assistant has 10 tools on your local server: read-only get_overview, list_projects, list_tasks (filterable by project or status), list_agents, list_approvals, list_schedules, and search_knowledge, plus three safe writes: create_project, create_task, and update_task_status. Allowed task statuses are queued, in_progress, blocked, review, and done. Tools run through the local API with your own signed-in credentials, so normal permissions and audit logging apply. For destructive or sensitive jobs — deleting projects or tasks, minting agent tokens, or changing spending/billing — the assistant declines and points you to the dedicated UI pages.",
        "image": "/guides/chat-with-selfhosted-assistant/step-5.webp",
        "imageAlt": "Assistant reply with clean bullets and a Suggested next step heading after listing projects",
        "caption": "Follow-up reply with structured headings, bullets, and workspace lookup results.",
        "callouts": [],
        "expectedResult": "You should see headings and bullets you can act on, and tool pills for any workspace changes the assistant made."
      },
      {
        "title": "Switch providers, use local models, or disconnect in Settings",
        "body": "Click the sliders icon (aria-label Assistant settings) in the header any time to open Settings, or click Back to chat to return without changing anything. The screenshot shows the BYOK form before saving (the header badge still reads Not connected). On the BYOK token tab you can pick DeepSeek (https://api.deepseek.com/v1, deepseek-chat), OpenAI (https://api.openai.com/v1, gpt-4o-mini), or Custom / Ollama (defaults to http://127.0.0.1:11434/v1 on your own machine). Enter a Base URL, Model (required for Custom / Ollama), and Provider API key (at least 8 characters), then click Save BYOK token. Tokens are stored only on this local server and shown again only as a masked preview with the last four characters. Use Disconnect token in the Connected token box to delete the saved token from the server; sending with a disconnected token brings back the setup prompt while keeping your draft.",
        "image": "/guides/chat-with-selfhosted-assistant/step-6.webp",
        "imageAlt": "Assistant BYOK token settings tab with DeepSeek, OpenAI, and Custom / Ollama presets",
        "caption": "The BYOK token tab lets you switch providers or point the assistant at a local Ollama server.",
        "callouts": [],
        "expectedResult": "You should see preset buttons fill in the Base URL and Model fields and Save BYOK token verify the new key."
      }
    ],
    "faq": [
      {
        "q": "Why did my message disappear and Settings open after I pressed send?",
        "a": "That happens when no token is configured (or your connection row was removed): the chat endpoint returns HTTP 409 and the panel switches to Settings. Your message text was not lost — it is restored into the composer draft so you can connect a token and send it again."
      },
      {
        "q": "What if the model endpoint times out or rejects a chat request?",
        "a": "Chat failures other than HTTP 409 show a red error banner above the composer with a Retry button, and your typed text is put back into the draft box. Upstream model timeouts or non-2xx responses return HTTP 502 with 'Assistant model request failed. Check your token, model and endpoint.'"
      },
      {
        "q": "Where is my API token stored, and can I view it again?",
        "a": "The token is saved per user in the local SQLite database on your self-hosted server and verified against the endpoint's /models route before saving. After saving, only a masked preview (prefix plus last four characters) is returned or displayed; use Disconnect token to remove it."
      },
      {
        "q": "Does closing the assistant with Escape or reloading the page erase chat history?",
        "a": "Pressing Escape or the X button only hides the dialog, so messages remain in memory while you navigate around Mission Control. A full browser page reload resets the chat messages on screen because conversations are kept in component state, not in the database."
      },
      {
        "q": "Can the assistant delete tasks or create agent tokens for me?",
        "a": "No. The backend only exposes list/read tools plus create_project, create_task, and update_task_status (for queued, in_progress, blocked, review, or done). It explicitly refuses deletions, agent-token minting, and spending or billing changes, directing you to the dedicated UI pages instead."
      }
    ],
    "relatedSlugs": [
      "connect-flightplan-assistant-token",
      "use-byok-token-assistant",
      "kanban-board-drag-and-statuses",
      "approvals-human-in-the-loop",
      "workers-and-agent-roster"
    ]
  }
];
