import React, { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  LayoutDashboard, BookOpen, Package, Truck, Wallet, UserRound, LogOut, Loader2, Minus, Plus, AlertTriangle,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { isAuthorLoggedIn, clearAuthorToken, authorFetchJson } from '@/lib/authorAuth';

const money = (n) => `${Number(n || 0).toLocaleString('fr-FR')} FCFA`;
const day = (iso) => (iso ? new Date(`${iso}T12:00:00Z`).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' }) : '—');

const MENU = [
  ['', 'Tableau de bord', LayoutDashboard],
  ['livres', 'Mes livres', BookOpen],
  ['stock', 'Stock', Package],
  ['commandes', 'Commandes', Truck],
  ['versements', 'Versements', Wallet],
  ['compte', 'Mon compte', UserRound],
];

const STATUS = {
  a_preparer: ['À préparer', 'bg-amber-100 text-amber-800'],
  envoyee: ['Envoyée', 'bg-sky-100 text-sky-800'],
  livree: ['Livrée', 'bg-emerald-100 text-emerald-800'],
};

function Badge({ status }) {
  const [label, cls] = STATUS[status] || [status, 'bg-muted text-foreground'];
  return <span className={`inline-block rounded-full px-2.5 py-0.5 text-xs font-medium ${cls}`}>{label}</span>;
}

function Table({ head, rows, empty, right = [] }) {
  return (
    <div className="bg-white border border-border/50 rounded-xl overflow-x-auto">
      <table className="w-full text-sm">
        <thead className="bg-muted/40 text-left">
          <tr>{head.map((h, i) => <th key={h} className={`px-4 py-3 font-medium text-muted-foreground whitespace-nowrap ${right.includes(i) ? 'text-right' : ''}`}>{h}</th>)}</tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i} className="border-t border-border/30">
              {r.map((c, j) => <td key={j} className={`px-4 py-3 ${right.includes(j) ? 'text-right' : ''}`}>{c}</td>)}
            </tr>
          ))}
          {rows.length === 0 && (
            <tr><td colSpan={head.length} className="px-4 py-6 text-center text-muted-foreground">{empty}</td></tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

function Stat({ label, value, strong }) {
  return (
    <div className={`rounded-xl p-5 ${strong ? 'bg-primary text-primary-foreground' : 'bg-muted/40'}`}>
      <p className={`text-xs uppercase tracking-wide mb-1 ${strong ? 'text-primary-foreground/70' : 'text-muted-foreground'}`}>{label}</p>
      <p className={`text-xl font-bold ${strong ? '' : 'text-primary'}`}>{value}</p>
    </div>
  );
}

function H2({ children }) {
  return <h2 className="font-serif text-xl font-semibold text-primary mb-3">{children}</h2>;
}

// ── Sections ─────────────────────────────────────────────────

function Dashboard({ space, orders }) {
  const { totals, month, next_payout: np, low_stock: low, to_prepare: toPrepare, kinds } = space;
  return (
    <div className="space-y-8">
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <Stat label="Ventes ce mois-ci" value={month.sold} />
        <Stat label="Gagné ce mois-ci" value={money(month.earned)} />
        <Stat label="Total gagné" value={money(totals.earned)} />
        <Stat strong label={`Prochain versement · ${day(np.date)}`} value={money(np.amount)} />
      </div>

      {toPrepare > 0 && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          <strong>{toPrepare} commande{toPrepare > 1 ? 's' : ''} à préparer.</strong>{' '}
          <Link to="/auteur/espace/commandes" className="underline underline-offset-4">Voir les commandes</Link>
        </div>
      )}
      {low.map((b) => (
        <div key={b.title} className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900 flex gap-2">
          <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
          <span>Stock bas pour « {b.title} » : il en reste {b.left}. <Link to="/auteur/espace/stock" className="underline underline-offset-4">Mettre à jour</Link></span>
        </div>
      ))}

      <section>
        <H2>Dernières ventes</H2>
        <Table
          right={[3, 4]}
          head={['Date', 'Livre', 'Format', 'Prix payé', 'Votre part']}
          rows={space.recent_sales.slice(0, 8).map((s) => [day(s.date), s.title, s.kind === 'physique' ? 'Papier' : 'Ebook', money(s.gross), money(s.earned)])}
          empty="Aucune vente pour l'instant"
        />
      </section>
      <p className="text-xs text-muted-foreground">
        Ebook : {money(kinds.ebook.earned)} · Papier : {money(kinds.physique.earned)}.
        Vous touchez {100 - space.author.commission_percent}% du prix payé, NGU garde {space.author.commission_percent}%.
      </p>
    </div>
  );
}

function Books({ space }) {
  return (
    <div>
      <H2>Mes livres</H2>
      <Table
        right={[1, 2, 3]}
        head={['Livre', 'Prix ebook', 'Prix papier', 'Stock papier']}
        rows={space.books.map((b) => [
          b.title,
          b.ebook_price ? money(b.ebook_price) : '—',
          b.physical_price ? money(b.physical_price) : '—',
          b.physical_price ? (b.stock ? b.stock.left : 'Non renseigné') : '—',
        ])}
        empty="Aucun livre rattaché à votre compte pour l'instant"
      />
      <p className="text-xs text-muted-foreground mt-3">Pour changer un prix ou une description, contactez NGU.</p>
    </div>
  );
}

function StockRow({ book, onSaved }) {
  const [qty, setQty] = useState(book.stock ? book.stock.quantity : 0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const dirty = !book.stock || qty !== book.stock.quantity;

  const save = async () => {
    setBusy(true); setError(''); setSaved(false);
    try {
      await authorFetchJson('/api/author/stock', { method: 'POST', body: { book_id: book.book_id, quantity: qty } });
      setSaved(true);
      onSaved();
    } catch (e) {
      setError(e.message || "Impossible d'enregistrer.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="bg-white border border-border/50 rounded-xl p-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <p className="font-medium text-primary">{book.title}</p>
          <p className="text-sm text-muted-foreground">
            {book.stock ? `Il en reste ${book.stock.left} sur ${book.stock.quantity} comptés.` : 'Stock non renseigné : le livre papier ne peut pas être suivi.'}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button type="button" aria-label="Moins" className="w-9 h-9 rounded-full border border-border flex items-center justify-center" onClick={() => setQty(Math.max(0, qty - 1))}><Minus className="w-4 h-4" /></button>
          <Input type="number" min="0" value={qty} onChange={(e) => setQty(Math.max(0, parseInt(e.target.value || '0', 10)))} className="w-24 text-center" />
          <button type="button" aria-label="Plus" className="w-9 h-9 rounded-full border border-border flex items-center justify-center" onClick={() => setQty(qty + 1)}><Plus className="w-4 h-4" /></button>
          <Button onClick={save} disabled={busy || !dirty} className="rounded-full gap-2 bg-accent hover:bg-accent/90 text-accent-foreground">
            {busy && <Loader2 className="w-4 h-4 animate-spin" />} Enregistrer
          </Button>
        </div>
      </div>
      {error && <p className="text-sm text-destructive mt-2">{error}</p>}
      {saved && !dirty && <p className="text-sm text-emerald-700 mt-2">Stock mis à jour.</p>}
    </div>
  );
}

function Stock({ space, reload }) {
  const paper = space.books.filter((b) => b.physical_price > 0);
  return (
    <div className="space-y-4">
      <H2>Stock</H2>
      <p className="text-sm text-muted-foreground">
        Vous gardez vos exemplaires chez vous. Indiquez ici combien vous en avez : le chiffre baisse à chaque vente.
        Quand vous réapprovisionnez, entrez le nouveau total.
      </p>
      {paper.map((b) => <StockRow key={b.book_id + (b.stock ? b.stock.quantity : 'n')} book={b} onSaved={reload} />)}
      {paper.length === 0 && <p className="text-muted-foreground">Aucun de vos livres n'a de version papier.</p>}
    </div>
  );
}

function Orders({ orders, reload }) {
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const setStatus = async (ref, status) => {
    setBusy(ref); setError('');
    try {
      await authorFetchJson(`/api/author/orders/${encodeURIComponent(ref)}/status`, { method: 'POST', body: { status } });
      await reload();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy('');
    }
  };
  return (
    <div className="space-y-4">
      <H2>Commandes de livres papier</H2>
      <p className="text-sm text-muted-foreground">
        Préparez et expédiez le colis à l'adresse du client. Vous êtes responsable de l'état du colis et de sa livraison.
      </p>
      {error && <p className="text-sm text-destructive">{error}</p>}
      <div className="space-y-3">
        {orders.map((o) => (
          <div key={o.reference} className="bg-white border border-border/50 rounded-xl p-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <p className="font-medium text-primary">{o.title} <span className="text-muted-foreground font-normal">· {o.short}</span></p>
                <p className="text-sm text-muted-foreground">{day(o.date)} · {money(o.amount)}</p>
              </div>
              <Badge status={o.status} />
            </div>
            <div className="mt-3 text-sm text-foreground/80">
              <p>{o.customer.name || 'Client'}{o.customer.phone ? ` · ${o.customer.phone}` : ''}</p>
              <p className="text-muted-foreground">
                {[o.customer.address, o.customer.district, o.customer.city, o.customer.country].filter(Boolean).join(', ') || 'Adresse non renseignée'}
              </p>
            </div>
            {o.status !== 'livree' && (
              <div className="mt-3">
                {o.status === 'a_preparer' ? (
                  <Button size="sm" disabled={busy === o.reference} onClick={() => setStatus(o.reference, 'envoyee')} className="rounded-full bg-accent hover:bg-accent/90 text-accent-foreground">
                    Marquer comme envoyée
                  </Button>
                ) : (
                  <Button size="sm" variant="outline" disabled={busy === o.reference} onClick={() => setStatus(o.reference, 'a_preparer')} className="rounded-full">
                    Remettre à préparer
                  </Button>
                )}
              </div>
            )}
          </div>
        ))}
        {orders.length === 0 && <p className="text-muted-foreground">Aucune commande de livre papier pour l'instant.</p>}
      </div>
    </div>
  );
}

function Payouts({ space }) {
  const { totals, next_payout: np, kinds } = space;
  return (
    <div className="space-y-8">
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <Stat label="Total gagné" value={money(totals.earned)} />
        <Stat label="Déjà versé" value={money(totals.paid)} />
        <Stat label="Ebook" value={money(kinds.ebook.earned)} />
        <Stat strong label={`Versement du ${day(np.date)}`} value={money(np.amount)} />
      </div>
      <p className="text-xs text-muted-foreground -mt-4">Papier : {money(kinds.physique.earned)}. Les versements ont lieu le 25 de chaque mois.</p>
      <section>
        <H2>Versements reçus</H2>
        <Table
          right={[2]}
          head={['Date', 'Note', 'Montant']}
          rows={space.payouts.map((p) => [day(p.date), p.note || '—', money(p.amount)])}
          empty="Aucun versement pour l'instant"
        />
      </section>
    </div>
  );
}

function Account() {
  const [me, setMe] = useState(null);
  const [phone, setPhone] = useState('');
  const [msg, setMsg] = useState('');
  const [cur, setCur] = useState('');
  const [next, setNext] = useState('');
  const [pwMsg, setPwMsg] = useState('');

  useEffect(() => {
    authorFetchJson('/api/author/me').then((d) => { setMe(d); setPhone(d.payout_phone || ''); }).catch(() => {});
  }, []);

  const savePhone = async () => {
    setMsg('');
    try {
      await authorFetchJson('/api/author/me', { method: 'PUT', body: { payout_phone: phone } });
      setMsg('Numéro enregistré.');
    } catch (e) { setMsg(e.message); }
  };
  const savePassword = async () => {
    setPwMsg('');
    if (next.length < 8) { setPwMsg('Le nouveau mot de passe doit contenir au moins 8 caractères.'); return; }
    try {
      await authorFetchJson('/api/author/change-password', { method: 'POST', body: { current_password: cur, new_password: next } });
      setCur(''); setNext(''); setPwMsg('Mot de passe modifié.');
    } catch (e) {
      setPwMsg(e.code === 'wrong_password' ? 'Mot de passe actuel incorrect.' : e.message);
    }
  };

  if (!me) return <Loader2 className="w-5 h-5 animate-spin text-muted-foreground" />;
  return (
    <div className="space-y-8 max-w-lg">
      <section className="space-y-3">
        <H2>Mon compte</H2>
        <p className="text-sm"><span className="text-muted-foreground">Nom :</span> {me.name}</p>
        <p className="text-sm"><span className="text-muted-foreground">Email :</span> {me.email}</p>
        <p className="text-sm"><span className="text-muted-foreground">Contrat :</span> {me.contract_status === 'signe' ? `Signé${me.contract_signed_at ? ` le ${day(me.contract_signed_at)}` : ''}` : 'À signer'}</p>
        {me.contract_url && <p className="text-sm"><a href={me.contract_url} target="_blank" rel="noreferrer" className="text-accent-text underline underline-offset-4">Voir mon contrat</a></p>}
      </section>
      <section className="space-y-3">
        <H2>Numéro de versement (Wave)</H2>
        <Input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+225 ..." />
        <Button onClick={savePhone} className="rounded-full bg-accent hover:bg-accent/90 text-accent-foreground">Enregistrer</Button>
        {msg && <p className="text-sm text-muted-foreground">{msg}</p>}
      </section>
      <section className="space-y-3">
        <H2>Changer mon mot de passe</H2>
        <Input type="password" value={cur} onChange={(e) => setCur(e.target.value)} placeholder="Mot de passe actuel" autoComplete="current-password" />
        <Input type="password" value={next} onChange={(e) => setNext(e.target.value)} placeholder="Nouveau mot de passe" autoComplete="new-password" />
        <Button onClick={savePassword} className="rounded-full bg-accent hover:bg-accent/90 text-accent-foreground">Modifier</Button>
        {pwMsg && <p className="text-sm text-muted-foreground">{pwMsg}</p>}
      </section>
    </div>
  );
}

// ── Page ─────────────────────────────────────────────────────

export default function AuthorSpace() {
  const navigate = useNavigate();
  const { section = '' } = useParams();
  const [space, setSpace] = useState(null);
  const [orders, setOrders] = useState([]);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      const [s, o] = await Promise.all([authorFetchJson('/api/author/space'), authorFetchJson('/api/author/orders')]);
      setSpace(s); setOrders(o);
    } catch (_) {
      setError('Impossible de charger vos données pour le moment.');
    }
  }, []);

  useEffect(() => {
    if (!isAuthorLoggedIn()) { navigate('/auteur'); return; }
    load();
  }, [navigate, load]);

  const logout = () => { clearAuthorToken(); navigate('/auteur'); };

  if (error) return <div className="max-w-md mx-auto px-6 py-24 text-center text-foreground/70">{error}</div>;
  if (!space) return <div className="py-24 text-center"><Loader2 className="w-6 h-6 animate-spin mx-auto text-muted-foreground" /></div>;

  const toPrepare = orders.filter((o) => o.status === 'a_preparer').length;

  let content;
  switch (section) {
    case 'livres': content = <Books space={space} />; break;
    case 'stock': content = <Stock space={space} reload={load} />; break;
    case 'commandes': content = <Orders orders={orders} reload={load} />; break;
    case 'versements': content = <Payouts space={space} />; break;
    case 'compte': content = <Account />; break;
    default: content = <Dashboard space={space} orders={orders} />;
  }

  return (
    <div className="max-w-6xl mx-auto px-6 py-10 md:py-14 grid md:grid-cols-[220px_1fr] gap-8">
      <aside>
        <p className="font-serif text-lg font-semibold text-primary">{space.author.name}</p>
        <p className="text-xs text-muted-foreground mb-4">Espace auteur</p>
        <nav className="flex md:flex-col gap-1 overflow-x-auto">
          {MENU.map(([key, label, Icon]) => {
            const active = key === section;
            return (
              <Link
                key={key}
                to={key ? `/auteur/espace/${key}` : '/auteur/espace'}
                className={`flex items-center gap-2 rounded-lg px-3 py-2 text-sm whitespace-nowrap transition-colors ${active ? 'bg-primary text-primary-foreground' : 'text-foreground/70 hover:bg-muted/60'}`}
              >
                <Icon className="w-4 h-4" /> {label}
                {key === 'commandes' && toPrepare > 0 && (
                  <span className="ml-auto rounded-full bg-accent text-accent-foreground text-xs px-2">{toPrepare}</span>
                )}
              </Link>
            );
          })}
        </nav>
        <button onClick={logout} className="mt-6 inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-destructive transition-colors">
          <LogOut className="w-4 h-4" /> Déconnexion
        </button>
      </aside>
      <main className="min-w-0">{content}</main>
    </div>
  );
}
