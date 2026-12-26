import { Link } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext.tsx';

/**
 * The Setup hub: one landing page for everything that configures the
 * restaurant, grouped by topic.
 *
 * Before this, each configuration screen (menu, partners, people,
 * riders, purchase categories, paid-from sources) sat as its own entry
 * in the top navigation, and the admin-only Settings screen linked to a
 * few of them in a footnote. As the POS grows that row becomes a wall of
 * links with no sense of what belongs with what. This page is the one
 * place a manager comes to set the restaurant up; the top bar keeps only
 * the day-to-day screens.
 *
 * It is a signpost, not a settings screen of its own — every card links
 * to the screen that already owns that configuration, so there is still
 * exactly one place each thing is edited. Admin-only destinations
 * (Settings) are shown only to admins; the rest need a manager.
 */
interface SetupLink {
  to: string;
  label: string;
  description: string;
  adminOnly?: boolean;
}

interface SetupGroup {
  title: string;
  blurb: string;
  links: SetupLink[];
}

const GROUPS: SetupGroup[] = [
  {
    title: 'Menu & pricing',
    blurb: 'What you sell and what it costs.',
    links: [
      {
        to: '/config/menu',
        label: 'Menu & prices',
        description: 'Categories, items, modifiers and their prices.',
      },
    ],
  },
  {
    title: 'Partners & money out',
    blurb: 'Who owns what, and how spending is recorded.',
    links: [
      {
        to: '/config/partners',
        label: 'Partners & ownership',
        description: 'The partners, and which menu items each one owns.',
      },
      {
        to: '/config/purchase-categories',
        label: 'Purchase categories',
        description: 'The kinds of purchase you record on the Purchases ledger.',
      },
      {
        to: '/config/purchase-sources',
        label: 'Paid-from sources',
        description: 'Where a purchase’s money came from — cash drawer, or a partner who fronted it. Shared by purchases, salaries and bills.',
      },
      {
        to: '/config/utility-types',
        label: 'Bill types',
        description: 'The kinds of utility bill you record (electricity, gas, rent…) on the monthly Utility bills ledger.',
      },
    ],
  },
  {
    title: 'Inventory',
    blurb: 'Ingredients and the recipes that use them.',
    links: [
      {
        to: '/config/ingredients',
        label: 'Ingredients',
        description: 'What the kitchen buys and cooks with, tracked in grams.',
      },
      {
        to: '/config/recipes',
        label: 'Recipe book',
        description: 'How many grams of each ingredient a dish uses. A record for now — stock tracking comes later.',
      },
    ],
  },
  {
    title: 'People',
    blurb: 'The staff the restaurant tracks.',
    links: [
      {
        to: '/config/people',
        label: 'People (staff meals)',
        description: 'Staff and owners whose meals are rung up and tracked.',
      },
      {
        to: '/config/workers',
        label: 'Workers (salaries)',
        description: 'The staff paid a daily wage, and their daily rates — used by the Salaries ledger.',
      },
      {
        to: '/config/riders',
        label: 'Riders',
        description: 'The delivery riders orders can be assigned to.',
      },
    ],
  },
  {
    title: 'Administration',
    blurb: 'Restaurant details, receipts, payments, printer and login accounts.',
    links: [
      {
        to: '/settings',
        label: 'Settings',
        description: 'Restaurant name, receipt layout, service charge, payment methods and accounts, printer, and the users who sign in.',
        adminOnly: true,
      },
    ],
  },
];

export function SetupScreen(): JSX.Element {
  const { hasAtLeastRole } = useAuth();
  const isAdmin = hasAtLeastRole('admin');

  const groups = GROUPS.map((group) => ({
    ...group,
    links: group.links.filter((link) => !link.adminOnly || isAdmin),
  })).filter((group) => group.links.length > 0);

  return (
    <div className="col setup">
      <div>
        <p className="page-kicker">Set the restaurant up</p>
        <h1 style={{ margin: 0 }}>Setup</h1>
      </div>
      <p className="muted" style={{ marginTop: 0 }}>
        Everything that configures this restaurant, in one place. Each card opens the screen where that setting is edited.
      </p>

      {groups.map((group) => (
        <section key={group.title} className="col setup-group">
          <div>
            <h3 style={{ margin: 0 }}>{group.title}</h3>
            <p className="muted" style={{ margin: 0 }}>
              {group.blurb}
            </p>
          </div>
          <div className="grid setup-cards" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))', alignItems: 'start' }}>
            {group.links.map((link) => (
              <Link key={link.to} to={link.to} className="card setup-card">
                <strong>{link.label}</strong>
                <span className="muted">{link.description}</span>
              </Link>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
