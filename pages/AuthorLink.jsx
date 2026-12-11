import React, { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { requestAuthorLogin } from '@/lib/authorAuth';

export default function AuthorLink() {
  const [params] = useSearchParams();
  const reset = params.get('oubli') === '1';
  const [email, setEmail] = useState('');
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState('');

  const submit = async (e) => {
    e.preventDefault();
    if (!email.includes('@')) {
      setError('Saisissez votre adresse email.');
      return;
    }
    setError('');
    setSending(true);
    try {
      await requestAuthorLogin(email.trim(), reset ? 'reset' : 'first');
      setSent(true);
    } catch (_) {
      setError("Impossible d'envoyer la demande pour le moment. Réessayez dans un instant.");
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="max-w-md mx-auto px-6 py-20 md:py-28">
      <h1 className="font-serif text-3xl font-semibold text-primary mb-3">
        {reset ? 'Mot de passe oublié' : 'Première connexion'}
      </h1>
      {sent ? (
        <p className="text-foreground/70 leading-relaxed">
          Si cette adresse correspond à un compte auteur, un lien vient de vous être envoyé.
          Pensez à regarder dans vos spams. Le lien reste valable 15 minutes.
        </p>
      ) : (
        <>
          <p className="text-foreground/70 leading-relaxed mb-8">
            Saisissez l'adresse email que NGU a enregistrée pour vous. Nous vous envoyons un lien
            pour {reset ? 'choisir un nouveau mot de passe' : 'accéder à votre espace et choisir votre mot de passe'}.
          </p>
          <form onSubmit={submit} className="space-y-4">
            <Input
              type="email"
              value={email}
              onChange={(e) => { setEmail(e.target.value); setError(''); }}
              placeholder="votre@email.com"
            />
            {error && <p className="text-sm text-destructive">{error}</p>}
            <Button type="submit" disabled={sending} className="rounded-full gap-2 bg-accent hover:bg-accent/90 text-accent-foreground">
              {sending && <Loader2 className="w-4 h-4 animate-spin" />}
              Recevoir mon lien
            </Button>
          </form>
        </>
      )}
      <p className="mt-6 text-sm">
        <Link to="/auteur" className="text-accent-text underline underline-offset-4">Retour à la connexion</Link>
      </p>
    </div>
  );
}
