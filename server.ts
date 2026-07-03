import express from 'express';
import { createServer as createViteServer } from 'vite';
import dotenv from 'dotenv';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import QRCode from 'qrcode';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
app.use(express.json());

// PORT is hardcoded by infrastructure to 3000
const PORT = 3000;

// Configuration des secrets
const SEED_ADMIN_EMAIL = process.env.SEED_ADMIN_EMAIL || "immodakar@proton.me";
const SEED_ADMIN_PASSWORD = process.env.SEED_ADMIN_PASSWORD || "Anopatuy2w";
const HMAC_SECRET = process.env.HMAC_SECRET || "some-extremely-secure-key-1234567890-abcdef";

// Fichier de persistance locale pour la prévisualisation (simulation d'une base Supabase)
const DB_FILE = path.join(__dirname, 'db-mock.json');

interface Profile {
  id: string;
  nom: string;
  prenom: string;
  email: string;
  role: 'admin' | 'commercial';
  actif: boolean;
  passwordHash: string; // MD5/SHA simple pour simulation locale sécurisée
  created_at: string;
}

interface Tarif {
  id: string;
  climatisation: 'climatise' | 'non_climatise';
  escorte: 'avec_escorte' | 'sans_escorte';
  prix: number;
  actif: boolean;
}

interface Billet {
  id: string;
  numero_billet: string;
  nom_passager: string;
  prenom_passager: string;
  telephone: string;
  date_depart: string;
  heure_depart: string;
  climatisation: 'climatise' | 'non_climatise';
  escorte: 'avec_escorte' | 'sans_escorte';
  montant: number;
  statut: 'valide' | 'utilise' | 'annule';
  signature_qr: string;
  cree_par: string; // uuid
  cree_par_nom?: string;
  scanne_par?: string;
  scanne_le?: string;
  annule_par?: string;
  annule_le?: string;
  envoye: boolean;
  envoye_le?: string;
  envoye_par?: string;
  created_at: string;
}

interface DBType {
  profiles: Profile[];
  tarifs: Tarif[];
  billets: Billet[];
  compteur_billets: { [annee: number]: number };
  lockouts: { [email: string]: { attempts: number; lockedUntil?: string } };
}

// Initialisation de la base de données simulée
function readDB(): DBType {
  try {
    if (fs.existsSync(DB_FILE)) {
      const data = fs.readFileSync(DB_FILE, 'utf-8');
      return JSON.parse(data);
    }
  } catch (e) {
    console.error("Erreur de lecture DB locale, réinitialisation.", e);
  }

  // Base par défaut (avec l'admin de SEED)
  const defaultDB: DBType = {
    profiles: [
      {
        id: "admin-uuid-1111-2222",
        nom: "Principal",
        prenom: "Admin",
        email: SEED_ADMIN_EMAIL,
        role: "admin",
        actif: true,
        passwordHash: crypto.createHash('sha256').update(SEED_ADMIN_PASSWORD).digest('hex'),
        created_at: new Date().toISOString()
      },
      {
        id: "comm-uuid-1111-2222",
        nom: "Ndiaye",
        prenom: "Moussa",
        email: "commercial1@immodakar.sn",
        role: "commercial",
        actif: true,
        passwordHash: crypto.createHash('sha256').update("commercial123").digest('hex'),
        created_at: new Date().toISOString()
      }
    ],
    tarifs: [
      { id: "t1", climatisation: "non_climatise", escorte: "sans_escorte", prix: 10000, actif: true },
      { id: "t2", climatisation: "climatise", escorte: "sans_escorte", prix: 12500, actif: true },
      { id: "t3", climatisation: "non_climatise", escorte: "avec_escorte", prix: 12500, actif: true },
      { id: "t4", climatisation: "climatise", escorte: "avec_escorte", prix: 15000, actif: true }
    ],
    billets: [
      {
        id: "b1",
        numero_billet: "IMD-2026-000482",
        nom_passager: "Ndiaye",
        prenom_passager: "Moussa",
        telephone: "771234567",
        date_depart: "2026-07-15",
        heure_depart: "08:30",
        climatisation: "climatise",
        escorte: "avec_escorte",
        montant: 15000,
        statut: "valide",
        signature_qr: "mock-sig-1",
        cree_par: "comm-uuid-1111-2222",
        cree_par_nom: "Moussa Ndiaye",
        envoye: true,
        envoye_le: "2026-07-02T10:00:00.000Z",
        envoye_par: "comm-uuid-1111-2222",
        created_at: "2026-07-02T09:00:00.000Z"
      },
      {
        id: "b2",
        numero_billet: "IMD-2026-000481",
        nom_passager: "Sarr",
        prenom_passager: "Awa",
        telephone: "785541233",
        date_depart: "2026-07-10",
        heure_depart: "08:30",
        climatisation: "non_climatise",
        escorte: "sans_escorte",
        montant: 10000,
        statut: "utilise",
        signature_qr: "mock-sig-2",
        cree_par: "comm-uuid-1111-2222",
        cree_par_nom: "Moussa Ndiaye",
        scanne_par: "comm-uuid-1111-2222",
        scanne_le: "2026-07-02T14:22:00.000Z",
        envoye: false,
        created_at: "2026-07-02T08:00:00.000Z"
      },
      {
        id: "b3",
        numero_billet: "IMD-2026-000480",
        nom_passager: "Diop",
        prenom_passager: "Cheikh Anta",
        telephone: "708821099",
        date_depart: "2026-07-05",
        heure_depart: "14:00",
        climatisation: "climatise",
        escorte: "sans_escorte",
        montant: 12500,
        statut: "annule",
        signature_qr: "mock-sig-3",
        cree_par: "comm-uuid-1111-2222",
        cree_par_nom: "Moussa Ndiaye",
        annule_par: "admin-uuid-1111-2222",
        annule_le: "2026-07-02T15:00:00.000Z",
        envoye: false,
        created_at: "2026-07-01T14:00:00.000Z"
      },
      {
        id: "b4",
        numero_billet: "IMD-2026-000479",
        nom_passager: "Diallo",
        prenom_passager: "Fatou",
        telephone: "770000011",
        date_depart: "2026-07-04",
        heure_depart: "14:00",
        climatisation: "non_climatise",
        escorte: "sans_escorte",
        montant: 10000,
        statut: "valide",
        signature_qr: "mock-sig-4",
        cree_par: "comm-uuid-1111-2222",
        cree_par_nom: "Moussa Ndiaye",
        envoye: false,
        created_at: "2026-07-01T13:00:00.000Z"
      }
    ],
    compteur_billets: { 2026: 482 },
    lockouts: {}
  };

  writeDB(defaultDB);
  return defaultDB;
}

function writeDB(data: DBType) {
  try {
    fs.writeFileSync(DB_FILE, JSON.stringify(data, null, 2), 'utf-8');
  } catch (e) {
    console.error("Erreur d'écriture DB locale", e);
  }
}

// Fonction utilitaire pour signer HMAC
function computeHMAC(payload: string): string {
  return crypto.createHmac('sha256', HMAC_SECRET).update(payload).digest('hex');
}

// Middleware d'authentification par Token
function authenticateToken(req: any, res: any, next: any) {
  const authHeader = req.headers['authorization'];
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: "Session expirée ou invalide. Veuillez vous reconnecter." });
  }

  const token = authHeader.split(' ')[1];
  try {
    // Dans notre cas de simulation, le token est simplement l'ID utilisateur encodé ou direct
    // Pour des raisons de sécurité, on valide que l'utilisateur existe dans notre profil
    const db = readDB();
    const user = db.profiles.find(p => p.id === token);
    if (!user) {
      return res.status(401).json({ error: "Utilisateur non trouvé ou session invalide." });
    }
    if (!user.actif) {
      return res.status(403).json({ error: "Ce compte a été désactivé par l'administrateur." });
    }
    req.user = user;
    next();
  } catch (e) {
    return res.status(401).json({ error: "Jeton d'authentification invalide" });
  }
}

// ==========================================
// ROUTES API BACKEND SÉCURISÉES
// ==========================================

// Authentification
app.post('/api/auth/login', (req, res) => {
  const { email, password } = req.body;
  if (!email || !password) {
    return res.status(400).json({ error: "Veuillez fournir un email et un mot de passe." });
  }

  const db = readDB();
  const normalizedEmail = email.toLowerCase().trim();

  // Gestion du lockout après 5 tentatives échouées
  const lockoutState = db.lockouts[normalizedEmail];
  if (lockoutState && lockoutState.lockedUntil) {
    const lockedTime = new Date(lockoutState.lockedUntil).getTime();
    if (lockedTime > Date.now()) {
      const minutesRemaining = Math.ceil((lockedTime - Date.now()) / 60000);
      return res.status(429).json({ error: `Compte verrouillé temporairement en raison de trop nombreuses tentatives infructueuses. Veuillez réessayer dans ${minutesRemaining} minute(s).` });
    } else {
      // Déverrouiller
      delete db.lockouts[normalizedEmail];
      writeDB(db);
    }
  }

  const user = db.profiles.find(p => p.email.toLowerCase().trim() === normalizedEmail);
  const providedHash = crypto.createHash('sha256').update(password).digest('hex');

  if (!user || user.passwordHash !== providedHash) {
    // Incrémenter les tentatives ratées
    const currentAttempts = (lockoutState?.attempts || 0) + 1;
    if (currentAttempts >= 5) {
      const lockedUntil = new Date(Date.now() + 15 * 60 * 1000).toISOString(); // 15 mins
      db.lockouts[normalizedEmail] = { attempts: currentAttempts, lockedUntil };
      writeDB(db);
      return res.status(429).json({ error: "Compte verrouillé temporairement pour 15 minutes suite à 5 tentatives échouées." });
    } else {
      db.lockouts[normalizedEmail] = { attempts: currentAttempts };
      writeDB(db);
      return res.status(400).json({ error: `Identifiants incorrects. Tentatives restantes avant verrouillage : ${5 - currentAttempts}.` });
    }
  }

  if (!user.actif) {
    return res.status(403).json({ error: "Votre compte est inactif. Contactez l'administrateur." });
  }

  // Connexion réussie : réinitialiser lockout
  delete db.lockouts[normalizedEmail];
  writeDB(db);

  // Le token retourné est l'id utilisateur (simulé)
  return res.json({
    success: true,
    token: user.id,
    profile: {
      id: user.id,
      nom: user.nom,
      prenom: user.prenom,
      email: user.email,
      role: user.role,
      actif: user.actif
    }
  });
});

// Changer mot de passe de l'admin
app.post('/api/auth/change-password', authenticateToken, (req: any, res) => {
  if (req.user.role !== 'admin') {
    return res.status(403).json({ error: "Seul l'administrateur peut effectuer cette opération." });
  }

  const { newPassword } = req.body;
  if (!newPassword || newPassword.length < 6) {
    return res.status(400).json({ error: "Le mot de passe doit contenir au moins 6 caractères." });
  }

  const db = readDB();
  const index = db.profiles.findIndex(p => p.id === req.user.id);
  if (index !== -1) {
    db.profiles[index].passwordHash = crypto.createHash('sha256').update(newPassword).digest('hex');
    writeDB(db);
    return res.json({ success: true, message: "Mot de passe modifié avec succès." });
  }
  return res.status(500).json({ error: "Erreur lors du changement de mot de passe." });
});

// Tarifs
app.get('/api/tarifs', authenticateToken, (req, res) => {
  const db = readDB();
  return res.json(db.tarifs);
});

app.post('/api/tarifs', authenticateToken, (req: any, res) => {
  if (req.user.role !== 'admin') {
    return res.status(403).json({ error: "Accès refusé" });
  }

  const newTarifs = req.body;
  if (!Array.isArray(newTarifs) || newTarifs.length !== 4) {
    return res.status(400).json({ error: "Données tarifaires incorrectes" });
  }

  const db = readDB();
  db.tarifs = newTarifs.map((t: any) => ({
    id: t.id,
    climatisation: t.climatisation,
    escorte: t.escorte,
    prix: Number(t.prix) || 0,
    actif: true
  }));

  writeDB(db);
  return res.json({ success: true, tarifs: db.tarifs });
});

// Commerciaux (Administration)
app.get('/api/admin/profiles', authenticateToken, (req: any, res) => {
  if (req.user.role !== 'admin') {
    return res.status(403).json({ error: "Accès refusé" });
  }
  const db = readDB();
  // Ne pas renvoyer le passwordHash
  const cleanProfiles = db.profiles.map(p => ({
    id: p.id,
    nom: p.nom,
    prenom: p.prenom,
    email: p.email,
    role: p.role,
    actif: p.actif,
    created_at: p.created_at
  }));
  return res.json(cleanProfiles);
});

app.post('/api/admin/profiles', authenticateToken, (req: any, res) => {
  if (req.user.role !== 'admin') {
    return res.status(403).json({ error: "Accès refusé" });
  }

  const { action, nom, prenom, email, password, profileId, actif } = req.body;
  const db = readDB();

  if (action === "create") {
    if (!nom || !prenom || !email || !password) {
      return res.status(400).json({ error: "Tous les champs sont requis." });
    }
    if (db.profiles.some(p => p.email.toLowerCase() === email.toLowerCase())) {
      return res.status(400).json({ error: "Cet email est déjà utilisé." });
    }

    const newProfile: Profile = {
      id: "comm-uuid-" + crypto.randomUUID().slice(0, 8),
      nom,
      prenom,
      email: email.toLowerCase().trim(),
      role: 'commercial',
      actif: true,
      passwordHash: crypto.createHash('sha256').update(password).digest('hex'),
      created_at: new Date().toISOString()
    };

    db.profiles.push(newProfile);
    writeDB(db);
    return res.status(201).json({ success: true, profile: { id: newProfile.id, nom, prenom, email, role: 'commercial', actif: true } });
  }

  if (action === "toggle_status") {
    const idx = db.profiles.findIndex(p => p.id === profileId);
    if (idx === -1) return res.status(404).json({ error: "Commercial introuvable" });
    if (db.profiles[idx].role === 'admin') return res.status(400).json({ error: "Impossible de désactiver l'administrateur principal" });

    db.profiles[idx].actif = actif;
    writeDB(db);
    return res.json({ success: true });
  }

  if (action === "reset_password") {
    if (!password || password.length < 6) return res.status(400).json({ error: "Mot de passe invalide." });
    const idx = db.profiles.findIndex(p => p.id === profileId);
    if (idx === -1) return res.status(404).json({ error: "Profil introuvable." });

    db.profiles[idx].passwordHash = crypto.createHash('sha256').update(password).digest('hex');
    writeDB(db);
    return res.json({ success: true, message: "Mot de passe réinitialisé avec succès." });
  }

  return res.status(400).json({ error: "Action non valide." });
});

// Billets
app.get('/api/billets', authenticateToken, (req: any, res) => {
  const db = readDB();
  // Filtrage selon le rôle : le commercial ne voit que ses propres billets, l'admin voit tout
  if (req.user.role === 'admin') {
    return res.json(db.billets);
  } else {
    const filtered = db.billets.filter(b => b.cree_par === req.user.id);
    return res.json(filtered);
  }
});

// Création de billet
app.post('/api/billets', authenticateToken, (req: any, res) => {
  const { nom_passager, prenom_passager, telephone, date_depart, heure_depart, climatisation, escorte } = req.body;

  // Validation serveur stricte
  if (!nom_passager?.trim() || !prenom_passager?.trim()) {
    return res.status(400).json({ error: "Nom et prénom du passager requis" });
  }
  if (!/^7[0-9]{8}$/.test(telephone)) {
    return res.status(400).json({ error: "Format téléphone sénégalais invalide (ex: 771234567)" });
  }
  
  const dateObj = new Date(date_depart);
  const nowDay = new Date();
  nowDay.setHours(0, 0, 0, 0);
  if (isNaN(dateObj.getTime()) || dateObj < nowDay) {
    return res.status(400).json({ error: "La date de départ ne peut pas être dans le passé." });
  }

  const db = readDB();

  // Déterminer le montant selon les tarifs
  const tarif = db.tarifs.find(t => t.climatisation === climatisation && t.escorte === escorte && t.actif);
  if (!tarif) {
    return res.status(400).json({ error: "Tarif introuvable pour les options choisies" });
  }
  const montant = tarif.prix;

  // Numéro atomique de billet par année
  const annee = new Date(date_depart).getFullYear();
  const dernierNumero = (db.compteur_billets[annee] || 0) + 1;
  db.compteur_billets[annee] = dernierNumero;

  const numeroBillet = `IMD-${annee}-${String(dernierNumero).padStart(6, '0')}`;

  // Signature HMAC
  const timestamp = new Date().toISOString();
  const signature_qr = computeHMAC(`${numeroBillet}|${timestamp}`);

  const nouveauBillet: Billet = {
    id: "billet-uuid-" + crypto.randomUUID().slice(0, 8),
    numero_billet: numeroBillet,
    nom_passager: nom_passager.trim(),
    prenom_passager: prenom_passager.trim(),
    telephone,
    date_depart,
    heure_depart,
    climatisation,
    escorte,
    montant,
    statut: "valide",
    signature_qr,
    cree_par: req.user.id,
    cree_par_nom: `${req.user.prenom} ${req.user.nom}`,
    envoye: false,
    created_at: timestamp
  };

  db.billets.unshift(nouveauBillet); // plus récent d'abord
  writeDB(db);

  // Payload du QR Code
  const qrPayload = {
    num: numeroBillet,
    nom: nom_passager.trim(),
    prenom: prenom_passager.trim(),
    date: date_depart,
    heure: heure_depart,
    clim: climatisation,
    esc: escorte,
    montant,
    ts: timestamp
  };
  const base64Payload = Buffer.from(JSON.stringify(qrPayload)).toString('base64');
  const qrCodeString = `${base64Payload}.${signature_qr}`;

  return res.status(201).json({
    success: true,
    billet: nouveauBillet,
    qrCodeString
  });
});

// Scan & vérification de billet
app.post('/api/billets/scan', authenticateToken, (req: any, res) => {
  const { qrCodeString } = req.body;
  if (!qrCodeString || !qrCodeString.includes('.')) {
    return res.status(400).json({ error: "Format du QR Code incorrect ou illisible." });
  }

  const [base64Payload, signatureRecue] = qrCodeString.split('.');
  let payload;
  try {
    payload = JSON.parse(Buffer.from(base64Payload, 'base64').toString('utf-8'));
  } catch (e) {
    return res.status(400).json({ error: "QR Code non décodable." });
  }

  const { num, ts } = payload;
  if (!num || !ts) {
    return res.status(400).json({ error: "Contenu du QR Code corrompu." });
  }

  // Recalculer la signature HMAC locale pour s'assurer que le QR n'a pas été forgé
  const expectedHMAC = computeHMAC(`${num}|${ts}`);
  if (expectedHMAC !== signatureRecue) {
    return res.status(403).json({ error: "Signature de sécurité non reconnue ! Tentative de fraude détectée" });
  }

  const db = readDB();
  const bIndex = db.billets.findIndex(b => b.numero_billet === num);
  if (bIndex === -1) {
    return res.status(404).json({ error: "Billet inexistant dans notre système." });
  }

  const billet = db.billets[bIndex];

  if (billet.statut === "utilise") {
    // Retrouver qui l'a scanné
    const scanneur = db.profiles.find(p => p.id === billet.scanne_par);
    const scanneurNom = scanneur ? `${scanneur.prenom} ${scanneur.nom}` : "Inconnu";
    return res.json({
      status: "deja_utilise",
      error: "Billet DÉJÀ UTILISÉ !",
      scanne_le: billet.scanne_le,
      scanne_par_nom: scanneurNom,
      billet
    });
  }

  if (billet.statut === "annule") {
    return res.json({
      status: "annule",
      error: "Billet ANNULÉ !",
      annule_le: billet.annule_le,
      billet
    });
  }

  // Valide -> Changer en "utilise"
  db.billets[bIndex].statut = "utilise";
  db.billets[bIndex].scanne_par = req.user.id;
  db.billets[bIndex].scanne_le = new Date().toISOString();

  writeDB(db);

  return res.json({
    success: true,
    status: "valide",
    message: "Embarquement autorisé !",
    billet: db.billets[bIndex]
  });
});

// Annulation (Admin uniquement)
app.post('/api/billets/annuler', authenticateToken, (req: any, res) => {
  if (req.user.role !== 'admin') {
    return res.status(403).json({ error: "Action réservée aux administrateurs." });
  }

  const { id } = req.body;
  const db = readDB();
  const idx = db.billets.findIndex(b => b.id === id);

  if (idx === -1) {
    return res.status(404).json({ error: "Billet introuvable." });
  }

  db.billets[idx].statut = 'annule';
  db.billets[idx].annule_par = req.user.id;
  db.billets[idx].annule_le = new Date().toISOString();

  writeDB(db);
  return res.json({ success: true, billet: db.billets[idx] });
});

// Envoi manuel de billet
app.post('/api/billets/envoyer', authenticateToken, (req: any, res) => {
  const { id } = req.body;
  const db = readDB();
  const idx = db.billets.findIndex(b => b.id === id);

  if (idx === -1) {
    return res.status(404).json({ error: "Billet introuvable." });
  }

  db.billets[idx].envoye = true;
  db.billets[idx].envoye_le = new Date().toISOString();
  db.billets[idx].envoye_par = req.user.id;

  writeDB(db);

  // URL signée simulée expirant à 30 jours
  const tokenUrl = crypto.randomBytes(16).toString('hex');
  const signedUrl = `${req.protocol}://${req.get('host')}/billet/telecharger/${id}?token=${tokenUrl}&exp=${Date.now() + 30 * 24 * 60 * 60 * 1000}`;

  return res.json({
    success: true,
    signedUrl,
    billet: db.billets[idx]
  });
});

// Endpoint de téléchargement de billet (rendu HTML -> impression)
app.get('/billet/telecharger/:id', async (req, res) => {
  const { id } = req.params;
  const db = readDB();
  const billet = db.billets.find(b => b.id === id);

  if (!billet) {
    return res.status(404).send("Billet introuvable");
  }

  // Générer le QR Code à la volée côté serveur pour la page imprimable
  // En codant en base64 le QR payload
  const qrPayload = {
    num: billet.numero_billet,
    nom: billet.nom_passager,
    prenom: billet.prenom_passager,
    date: billet.date_depart,
    heure: billet.heure_depart,
    clim: billet.climatisation,
    esc: billet.escorte,
    montant: billet.montant,
    ts: billet.created_at
  };
  const base64Payload = Buffer.from(JSON.stringify(qrPayload)).toString('base64');
  const qrCodeString = `${base64Payload}.${billet.signature_qr}`;

  let qrCodeDataUrl = '';
  try {
    qrCodeDataUrl = await QRCode.toDataURL(qrCodeString, {
      width: 180,
      margin: 1,
      color: {
        dark: '#0f172a',
        light: '#ffffff'
      }
    });
  } catch (err) {
    console.error("Erreur de génération du QR Code serveur", err);
  }

  const optionsText = `${billet.climatisation === 'climatise' ? 'Climatisé' : 'Non-Climatisé'} / ${billet.escorte === 'avec_escorte' ? 'Avec Escorte' : 'Sans Escorte'}`;

  // Rendu HTML d'impression
  const html = `
    <!DOCTYPE html>
    <html lang="fr">
    <head>
      <meta charset="UTF-8">
      <title>Billet IMMO DAKAR - ${billet.numero_billet}</title>
      <style>
        body { font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif; background-color: #f3f4f6; padding: 40px; margin: 0; color: #111827; }
        .ticket-card { max-width: 600px; margin: 0 auto; background: white; border: 1px solid #e5e7eb; border-radius: 12px; box-shadow: 0 4px 6px -1px rgba(0,0,0,0.1); overflow: hidden; }
        .ticket-header { background-color: #0f172a; color: white; padding: 24px; display: flex; justify-content: space-between; align-items: center; }
        .logo { font-size: 24px; font-weight: bold; italic: true; }
        .ticket-body { padding: 32px; }
        .row { display: flex; justify-content: space-between; margin-bottom: 20px; border-bottom: 1px dashed #f3f4f6; padding-bottom: 12px; }
        .label { color: #6b7280; font-size: 13px; text-transform: uppercase; font-weight: 600; }
        .value { font-weight: bold; font-size: 16px; }
        .qr-section { text-align: center; margin-top: 32px; padding: 20px; background-color: #fafafa; border-radius: 8px; display: flex; flex-direction: column; align-items: center; justify-content: center; }
        .qr-placeholder { font-size: 11px; color: #9ca3af; margin-top: 8px; font-family: monospace; }
        .footer { text-align: center; font-size: 11px; color: #9ca3af; padding: 20px; border-top: 1px solid #f3f4f6; }
        .print-btn { display: block; width: 100%; max-width: 200px; margin: 20px auto; padding: 10px; background: #0f172a; color: white; text-align: center; border: none; border-radius: 6px; font-weight: bold; cursor: pointer; }
        .qr-img { width: 180px; height: 180px; border: 1px solid #e5e7eb; padding: 4px; background: white; border-radius: 6px; }
        @media print {
          .print-btn { display: none; }
          body { background: white; padding: 0; }
          .ticket-card { border: none; box-shadow: none; max-width: 100%; }
        }
      </style>
    </head>
    <body>
      <div class="ticket-card">
        <div class="ticket-header">
          <div>
            <span class="logo">IMD</span>
            <div style="font-size: 11px; opacity: 0.8; margin-top: 4px;">IMMO DAKAR TRANSPORT</div>
          </div>
          <div style="text-align: right;">
            <div style="font-size: 11px; opacity: 0.8;">Billet officiel</div>
            <div style="font-size: 18px; font-weight: bold; font-family: monospace; margin-top: 4px;">${billet.numero_billet}</div>
          </div>
        </div>
        <div class="ticket-body">
          <div class="row">
            <div>
              <div class="label">Passager</div>
              <div class="value">${billet.prenom_passager} ${billet.nom_passager}</div>
            </div>
            <div style="text-align: right;">
              <div class="label">Téléphone</div>
              <div class="value">+221 ${billet.telephone}</div>
            </div>
          </div>

          <div class="row">
            <div>
              <div class="label">Date de départ</div>
              <div class="value">${new Date(billet.date_depart).toLocaleDateString('fr-FR', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' })}</div>
            </div>
            <div style="text-align: right;">
              <div class="label">Heure</div>
              <div class="value">${billet.heure_depart}</div>
            </div>
          </div>

          <div class="row">
            <div>
              <div class="label">Options</div>
              <div class="value">${optionsText}</div>
            </div>
            <div style="text-align: right;">
              <div class="label">Montant payé</div>
              <div class="value" style="font-size: 20px; color: #10b981;">${billet.montant.toLocaleString('fr-FR')} FCFA</div>
            </div>
          </div>

          <div class="qr-section">
            ${qrCodeDataUrl ? `<img class="qr-img" src="${qrCodeDataUrl}" alt="QR Code" />` : `<div style="color: #ef4444; font-size: 14px;">Erreur de génération du QR Code</div>`}
            <div class="qr-placeholder">Signature de sécurité HMAC active</div>
          </div>
        </div>
        <div class="footer">
          © 2026 IMMO DAKAR SERVICES - Document officiel cryptographique infalsifiable.
        </div>
      </div>

      <button class="print-btn" onclick="window.print()">Imprimer le billet</button>
    </body>
    </html>
  `;

  return res.send(html);
});

// ==========================================
// VITE DEV SERVER / PRODUCTION SERVING
// ==========================================

async function startServer() {
  // Configurer le serveur selon l'environnement
  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    // Mode développement : Intégration de Vite en middleware
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa'
    });

    app.use(vite.middlewares);
    console.log("Serveur Vite intégré en middleware.");
  } else {
    // Mode Production : Service des fichiers compilés de dist/
    const distPath = path.join(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
    console.log("Serveur configuré en mode production.");
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Serveur démarré et disponible sur http://localhost:${PORT}`);
  });
}

startServer().catch(err => {
  console.error("Échec du démarrage du serveur", err);
});
