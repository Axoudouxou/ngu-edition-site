import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { getSetToken, setAuthorPassword } from '@/lib/authorAuth';

export default function AuthorSetPassword() {
  const navigate = useNavigate();
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [expired, setExpired] = useState(!getSetToken());

  const submit = async (e) => {
    e.preventDefault();
    if (password.length < 8) { setError('Votre mot de passe doit contenir au moins 8 caractères.'); return; }
    if (password !== confirm) { setError('Les deux mots de passe ne sont pas identiques.'); return; }
    setError('');
    setBusy(true);
    try {
      await setAuthorPassword(password);
      navigate('/auteur/espace', { replace: true });
    } catch (err) {
      if (err.message === 'expired') setExpired(true);
      else setError(err.message === 'weak' ? 'Votre mot de passe doit contenir au moins 8 caractères.' : "Impossible d'enregistrer le mot de passe pour le moment.");
    } finally {
      setBusy(false);
    }
  };

  if (expired) {
    return (
      <div className="max-w-md mx-auto px-6 py-24 text-center">
        <h1 className="font-serif text-2xl font-semibold text-primary mb-3">Cette étape a expiré</h1>
        <p className="text-foreground/70 leading-relaxed mb-6">Demandez un nouveau lien pour choisir votre mot de passe.</p>
        <Link to="/auteur/lien" className="text-accent-text underline underline-offset-4">Recevoir un nouveau lien</Link>
      </div>
    );
  }

  return (
    <div className="max-w-md mx-auto px-6 py-20 md:py-28">
      <h1 className="font-serif text-3xl font-semibold text-primary mb-3">Choisissez votre mot de passe</h1>
      <p className="text-foreground/70 leading-relaxed mb-8">
        Il vous servira à vous connecter la prochaine fois, sans nouveau lien. 8 caractères minimum.
      </p>
      <form onSubmit={submit} className="space-y-4">
        <Input type="password" value={password} onChange={(e) => { setPassword(e.target.value); setError(''); }} placeholder="Mot de passe" autoComplete="new-password" />
        <Input type="password" value={confirm} onChange={(e) => { setConfirm(e.target.value); setError(''); }} placeholder="Confirmez le mot de passe" autoComplete="new-password" />
        {error && <p className="text-sm text-destructive">{error}</p>}
        <Button type="submit" disabled={busy} className="rounded-full gap-2 bg-accent hover:bg-accent/90 text-accent-foreground">
          {busy && <Loader2 className="w-4 h-4 animate-spin" />}
          Enregistrer et entrer
        </Button>
      </form>
    </div>
  );
}
