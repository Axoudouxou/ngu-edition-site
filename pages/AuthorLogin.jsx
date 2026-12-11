import React, { useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { isAuthorLoggedIn, loginAuthor } from '@/lib/authorAuth';

export default function AuthorLogin() {
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  if (isAuthorLoggedIn()) return <Navigate to="/auteur/espace" replace />;

  const submit = async (e) => {
    e.preventDefault();
    if (!email.includes('@') || !password) {
      setError('Saisissez votre email et votre mot de passe.');
      return;
    }
    setError('');
    setBusy(true);
    try {
      await loginAuthor(email.trim(), password);
      navigate('/auteur/espace', { replace: true });
    } catch (err) {
      setError(
        err.message === 'too_many'
          ? 'Trop de tentatives. Réessayez dans quelques minutes.'
          : 'Email ou mot de passe incorrect.'
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="max-w-md mx-auto px-6 py-20 md:py-28">
      <h1 className="font-serif text-3xl font-semibold text-primary mb-3">Espace auteur</h1>
      <p className="text-foreground/70 leading-relaxed mb-8">
        Connectez-vous pour suivre vos ventes, votre stock et vos commandes.
      </p>
      <form onSubmit={submit} className="space-y-4">
        <Input
          type="email"
          value={email}
          onChange={(e) => { setEmail(e.target.value); setError(''); }}
          placeholder="votre@email.com"
          autoComplete="username"
        />
        <Input
          type="password"
          value={password}
          onChange={(e) => { setPassword(e.target.value); setError(''); }}
          placeholder="Mot de passe"
          autoComplete="current-password"
        />
        {error && <p className="text-sm text-destructive">{error}</p>}
        <Button type="submit" disabled={busy} className="rounded-full gap-2 bg-accent hover:bg-accent/90 text-accent-foreground">
          {busy && <Loader2 className="w-4 h-4 animate-spin" />}
          Se connecter
        </Button>
      </form>
      <div className="mt-6 space-y-2 text-sm">
        <p><Link to="/auteur/lien?oubli=1" className="text-accent-text underline underline-offset-4">Mot de passe oublié ?</Link></p>
        <p className="text-foreground/70">
          Première connexion ?{' '}
          <Link to="/auteur/lien" className="text-accent-text underline underline-offset-4">Recevoir mon lien</Link>
        </p>
      </div>
    </div>
  );
}
