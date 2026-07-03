/**
 * CLOUDFLARE WORKER - PLATEFORME SECURISEE IMMO DAKAR TRANSPORT
 * 
 * Ce fichier contient le code de production à déployer sur Cloudflare Workers.
 * Il assure la logique métier sensible, la signature cryptographique HMAC,
 * la validation des entrées et l'interaction sécurisée avec Supabase (via service_role).
 */

export default {
  async fetch(request, env, ctx) {
    // 1. Configuration CORS & Content-Security-Policy
    const corsHeaders = {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, HEAD, POST, PUT, DELETE, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Client-Info",
      "Access-Control-Max-Age": "86400",
      "Content-Type": "application/json; charset=utf-8",
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "DENY",
      "Referrer-Policy": "no-referrer"
    };

    if (request.method === "OPTIONS") {
      return new Response(null, { headers: corsHeaders });
    }

    try {
      const url = new URL(request.url);
      const path = url.pathname;

      // 2. Initialisation des clés secrètes et configurations
      const HMAC_SECRET = env.HMAC_SECRET;
      const SUPABASE_URL = env.SUPABASE_URL;
      const SUPABASE_SERVICE_ROLE_KEY = env.SUPABASE_SERVICE_ROLE_KEY;

      if (!HMAC_SECRET || !SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
        return new Response(
          JSON.stringify({ error: "Configuration serveur incomplète (secrets manquants)." }),
          { status: 500, headers: corsHeaders }
        );
      }

      // 3. Routage des Endpoints Sécurisés
      
      // ==========================================
      // ENDPOINT: CRÉATION DE BILLET (COMMERCIAL)
      // ==========================================
      if (path === "/api/billets/create" && request.method === "POST") {
        const authUser = await getAuthenticatedUser(request, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
        if (!authUser || !authUser.id) {
          return new Response(JSON.stringify({ error: "Non autorisé" }), { status: 401, headers: corsHeaders });
        }

        const body = await request.json();
        const { nom_passager, prenom_passager, telephone, date_depart, heure_depart, climatisation, escorte } = body;

        // Validation stricte des données côté serveur
        if (!nom_passager?.trim() || !prenom_passager?.trim()) {
          return new Response(JSON.stringify({ error: "Nom et prénom obligatoires" }), { status: 400, headers: corsHeaders });
        }
        if (!/^7[0-9]{8}$/.test(telephone)) {
          return new Response(JSON.stringify({ error: "Numéro de téléphone sénégalais invalide (ex: 771234567)" }), { status: 400, headers: corsHeaders });
        }
        
        const dateDepartObj = new Date(date_depart);
        const aujourdhui = new Date();
        aujourdhui.setHours(0,0,0,0);
        if (isNaN(dateDepartObj.getTime()) || dateDepartObj < aujourdhui) {
          return new Response(JSON.stringify({ error: "La date de départ ne peut pas être dans le passé" }), { status: 400, headers: corsHeaders });
        }
        if (!heure_depart) {
          return new Response(JSON.stringify({ error: "Heure de départ requise" }), { status: 400, headers: corsHeaders });
        }
        if (!['climatise', 'non_climatise'].includes(climatisation)) {
          return new Response(JSON.stringify({ error: "Option de climatisation invalide" }), { status: 400, headers: corsHeaders });
        }
        if (!['avec_escorte', 'sans_escorte'].includes(escorte)) {
          return new Response(JSON.stringify({ error: "Option d'escorte invalide" }), { status: 400, headers: corsHeaders });
        }

        // Récupérer le tarif correspondant en base
        const tarifRes = await fetch(`${SUPABASE_URL}/rest/v1/tarifs?climatisation=eq.${climatisation}&escorte=eq.${escorte}&actif=eq.true`, {
          headers: {
            "apikey": SUPABASE_SERVICE_ROLE_KEY,
            "Authorization": `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`
          }
        });
        const tarifs = await tarifRes.json();
        if (!tarifs || tarifs.length === 0) {
          return new Response(JSON.stringify({ error: "Grille tarifaire introuvable pour cette configuration" }), { status: 400, headers: corsHeaders });
        }
        const montant = tarifs[0].prix;

        // Incrémentation atomique du compteur de billets par année
        const anneeEnCours = new Date().getFullYear();
        
        // On effectue une opération RPC ou un update sécurisé pour le compteur
        // Dans une implémentation Supabase, on utilise une fonction stockée ou une requête transactionnelle.
        // Ici, appel de la fonction stockée 'incrementer_compteur' créée sur Supabase
        const compteurRes = await fetch(`${SUPABASE_URL}/rest/v1/rpc/incrementer_compteur`, {
          method: "POST",
          headers: {
            "apikey": SUPABASE_SERVICE_ROLE_KEY,
            "Authorization": `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
            "Content-Type": "application/json"
          },
          body: JSON.stringify({ p_annee: anneeEnCours })
        });
        
        if (!compteurRes.ok) {
          return new Response(JSON.stringify({ error: "Erreur d'incrémentation du numéro de billet" }), { status: 500, headers: corsHeaders });
        }
        const dernierNumero = await compteurRes.json();
        const numeroBillet = `IMD-${anneeEnCours}-${String(dernierNumero).padStart(6, '0')}`;

        // Génération de la signature HMAC-SHA256
        const timestamp = new Date().toISOString();
        const payloadToSign = `${numeroBillet}|${timestamp}`;
        const signature_qr = await generateHMAC(payloadToSign, HMAC_SECRET);

        // Insertion du billet dans Supabase
        const insertRes = await fetch(`${SUPABASE_URL}/rest/v1/billets`, {
          method: "POST",
          headers: {
            "apikey": SUPABASE_SERVICE_ROLE_KEY,
            "Authorization": `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
            "Content-Type": "application/json",
            "Prefer": "return=representation"
          },
          body: JSON.stringify({
            numero_billet: numeroBillet,
            nom_passager,
            prenom_passager,
            telephone,
            date_depart,
            heure_depart,
            climatisation,
            escorte,
            montant,
            statut: 'valide',
            signature_qr,
            cree_par: authUser.id,
            created_at: timestamp
          })
        });

        if (!insertRes.ok) {
          const errMsg = await insertRes.text();
          return new Response(JSON.stringify({ error: "Échec de l'enregistrement du billet", details: errMsg }), { status: 500, headers: corsHeaders });
        }

        const nouveauxBillets = await insertRes.json();
        const billetCree = nouveauxBillets[0];

        // Construction du contenu QR Code: base64(payload JSON) + "." + signature
        const qrPayload = {
          num: numeroBillet,
          nom: nom_passager,
          prenom: prenom_passager,
          date: date_depart,
          heure: heure_depart,
          clim: climatisation,
          esc: escorte,
          montant: montant,
          ts: timestamp
        };
        const base64Payload = btoa(JSON.stringify(qrPayload));
        const qrCodeContent = `${base64Payload}.${signature_qr}`;

        return new Response(JSON.stringify({
          success: true,
          billet: billetCree,
          qrCodeContent
        }), { status: 201, headers: corsHeaders });
      }

      // ==========================================
      // ENDPOINT: VERIFICATION / SCAN (COMMERCIAL)
      // ==========================================
      if (path === "/api/billets/scan" && request.method === "POST") {
        const authUser = await getAuthenticatedUser(request, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
        if (!authUser || !authUser.id) {
          return new Response(JSON.stringify({ error: "Non autorisé" }), { status: 401, headers: corsHeaders });
        }

        const body = await request.json();
        const { qrCodeString } = body;

        if (!qrCodeString || !qrCodeString.includes(".")) {
          return new Response(JSON.stringify({ error: "QR Code invalide : format incorrect" }), { status: 400, headers: corsHeaders });
        }

        const [base64Payload, signatureRecue] = qrCodeString.split(".");
        let qrPayload;
        try {
          qrPayload = JSON.parse(atob(base64Payload));
        } catch (e) {
          return new Response(JSON.stringify({ error: "QR Code illisible" }), { status: 400, headers: corsHeaders });
        }

        const { num, ts } = qrPayload;
        if (!num || !ts) {
          return new Response(JSON.stringify({ error: "Contenu QR Code corrompu" }), { status: 400, headers: corsHeaders });
        }

        // Recalculer la signature HMAC locale pour s'assurer que le QR n'a pas été forgé
        const expectedPayload = `${num}|${ts}`;
        const calculatedSignature = await generateHMAC(expectedPayload, HMAC_SECRET);

        if (calculatedSignature !== signatureRecue) {
          return new Response(JSON.stringify({ error: "Signature invalide ! Tentative de fraude détectée" }), { status: 403, headers: corsHeaders });
        }

        // Récupérer le billet en base de données pour vérifier son statut réel
        const billetRes = await fetch(`${SUPABASE_URL}/rest/v1/billets?numero_billet=eq.${num}`, {
          headers: {
            "apikey": SUPABASE_SERVICE_ROLE_KEY,
            "Authorization": `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`
          }
        });
        const billets = await billetRes.json();
        if (!billets || billets.length === 0) {
          return new Response(JSON.stringify({ error: "Billet inexistant dans le système" }), { status: 404, headers: corsHeaders });
        }

        const billet = billets[0];

        if (billet.statut === "utilise") {
          return new Response(JSON.stringify({
            status: "deja_utilise",
            error: "Billet DÉJÀ UTILISÉ !",
            scanne_le: billet.scanne_le,
            scanne_par: billet.scanne_par,
            billet
          }), { status: 200, headers: corsHeaders });
        }

        if (billet.statut === "annule") {
          return new Response(JSON.stringify({
            status: "annule",
            error: "Billet ANNULÉ !",
            annule_le: billet.annule_le,
            billet
          }), { status: 200, headers: corsHeaders });
        }

        // Billet est valide -> Passage à l'état "utilise"
        const updateRes = await fetch(`${SUPABASE_URL}/rest/v1/billets?id=eq.${billet.id}`, {
          method: "PATCH",
          headers: {
            "apikey": SUPABASE_SERVICE_ROLE_KEY,
            "Authorization": `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
            "Content-Type": "application/json",
            "Prefer": "return=representation"
          },
          body: JSON.stringify({
            statut: "utilise",
            scanne_par: authUser.id,
            scanne_le: new Date().toISOString()
          })
        });

        if (!updateRes.ok) {
          return new Response(JSON.stringify({ error: "Impossible de valider le billet" }), { status: 500, headers: corsHeaders });
        }

        const billetsMisAJour = await updateRes.json();

        return new Response(JSON.stringify({
          success: true,
          status: "valide",
          message: "Embarquement autorisé !",
          billet: billetsMisAJour[0]
        }), { status: 200, headers: corsHeaders });
      }

      // ==========================================
      // ENDPOINT: ANNULATION (ADMIN ONLY)
      // ==========================================
      if (path === "/api/billets/annuler" && request.method === "POST") {
        const authUser = await getAuthenticatedUser(request, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
        const profile = await getUserProfile(authUser?.id, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
        if (!profile || profile.role !== "admin") {
          return new Response(JSON.stringify({ error: "Accès refusé : rôle administrateur requis" }), { status: 403, headers: corsHeaders });
        }

        const body = await request.json();
        const { billet_id } = body;

        const updateRes = await fetch(`${SUPABASE_URL}/rest/v1/billets?id=eq.${billet_id}`, {
          method: "PATCH",
          headers: {
            "apikey": SUPABASE_SERVICE_ROLE_KEY,
            "Authorization": `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
            "Content-Type": "application/json",
            "Prefer": "return=representation"
          },
          body: JSON.stringify({
            statut: "annule",
            annule_par: authUser.id,
            annule_le: new Date().toISOString()
          })
        });

        if (!updateRes.ok) {
          return new Response(JSON.stringify({ error: "Échec de l'annulation" }), { status: 500, headers: corsHeaders });
        }

        const annules = await updateRes.json();
        return new Response(JSON.stringify({ success: true, billet: annules[0] }), { status: 200, headers: corsHeaders });
      }

      // ==========================================
      // ENDPOINT: GESTION COMPTES COMMERCIAUX (ADMIN)
      // ==========================================
      if (path === "/api/admin/accounts" && request.method === "POST") {
        const authUser = await getAuthenticatedUser(request, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
        const profile = await getUserProfile(authUser?.id, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
        if (!profile || profile.role !== "admin") {
          return new Response(JSON.stringify({ error: "Accès refusé" }), { status: 403, headers: corsHeaders });
        }

        const body = await request.json();
        const { action, email, password, nom, prenom, user_id, actif } = body;

        // Action : Création
        if (action === "create") {
          // 1. Inscription dans Supabase Auth (via l'API Admin de Supabase)
          const signupRes = await fetch(`${SUPABASE_URL}/auth/v1/admin/users`, {
            method: "POST",
            headers: {
              "Authorization": `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
              "Content-Type": "application/json"
            },
            body: JSON.stringify({
              email,
              password,
              email_confirm: true,
              user_metadata: { nom, prenom, role: "commercial" }
            })
          });

          if (!signupRes.ok) {
            const err = await signupRes.json();
            return new Response(JSON.stringify({ error: "Échec création compte Auth", details: err }), { status: 400, headers: corsHeaders });
          }

          const createdUser = await signupRes.json();
          const userId = createdUser.user.id;

          // 2. Création immédiate dans le profil public
          await fetch(`${SUPABASE_URL}/rest/v1/profiles`, {
            method: "POST",
            headers: {
              "apikey": SUPABASE_SERVICE_ROLE_KEY,
              "Authorization": `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
              "Content-Type": "application/json"
            },
            body: JSON.stringify({
              id: userId,
              nom,
              prenom,
              role: "commercial",
              actif: true
            })
          });

          return new Response(JSON.stringify({ success: true, user: createdUser.user }), { status: 201, headers: corsHeaders });
        }

        // Action : Activation/Désactivation
        if (action === "toggle_status") {
          const statusRes = await fetch(`${SUPABASE_URL}/rest/v1/profiles?id=eq.${user_id}`, {
            method: "PATCH",
            headers: {
              "apikey": SUPABASE_SERVICE_ROLE_KEY,
              "Authorization": `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
              "Content-Type": "application/json"
            },
            body: JSON.stringify({ actif })
          });

          if (!statusRes.ok) {
            return new Response(JSON.stringify({ error: "Échec de modification du statut" }), { status: 500, headers: corsHeaders });
          }

          // Également suspendre ou rétablir au niveau Supabase Auth (facultatif mais recommandé)
          await fetch(`${SUPABASE_URL}/auth/v1/admin/users/${user_id}`, {
            method: "PUT",
            headers: {
              "Authorization": `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
              "Content-Type": "application/json"
            },
            body: JSON.stringify({
              ban_duration: actif ? "none" : "876000h" // Ban indéfini si inactif
            })
          });

          return new Response(JSON.stringify({ success: true }), { status: 200, headers: corsHeaders });
        }

        // Action : Réinitialisation mot de passe
        if (action === "reset_password") {
          const resetRes = await fetch(`${SUPABASE_URL}/auth/v1/admin/users/${user_id}`, {
            method: "PUT",
            headers: {
              "Authorization": `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
              "Content-Type": "application/json"
            },
            body: JSON.stringify({ password })
          });

          if (!resetRes.ok) {
            return new Response(JSON.stringify({ error: "Échec réinitialisation mot de passe" }), { status: 500, headers: corsHeaders });
          }

          return new Response(JSON.stringify({ success: true, message: "Mot de passe modifié avec succès" }), { status: 200, headers: corsHeaders });
        }

        return new Response(JSON.stringify({ error: "Action inconnue" }), { status: 400, headers: corsHeaders });
      }

      // 4. Si aucun endpoint ne correspond
      return new Response(JSON.stringify({ error: "Not Found" }), { status: 404, headers: corsHeaders });

    } catch (error) {
      return new Response(JSON.stringify({ error: error.message }), { status: 500, headers: corsHeaders });
    }
  }
};

// ====================================================================
// UTILITAIRES DE SÉCURITÉ ET CRYPTOGRAPHIE (Web Crypto API)
// ====================================================================

// Fonction d'authentification par JWT
async function getAuthenticatedUser(request, supabaseUrl, serviceKey) {
  const authHeader = request.headers.get("Authorization");
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return null;
  }
  const token = authHeader.split(" ")[1];

  // Validation du jeton auprès de Supabase Auth
  const verifyRes = await fetch(`${supabaseUrl}/auth/v1/user`, {
    headers: {
      "apikey": serviceKey,
      "Authorization": `Bearer ${token}`
    }
  });

  if (!verifyRes.ok) return null;
  return await verifyRes.json();
}

// Fonction de récupération du profil de l'utilisateur
async function getUserProfile(userId, supabaseUrl, serviceKey) {
  if (!userId) return null;
  const profileRes = await fetch(`${supabaseUrl}/rest/v1/profiles?id=eq.${userId}`, {
    headers: {
      "apikey": serviceKey,
      "Authorization": `Bearer ${serviceKey}`
    }
  });
  if (!profileRes.ok) return null;
  const profiles = await profileRes.json();
  return profiles[0] || null;
}

// Génération de signature HMAC-SHA256 à l'aide de Web Crypto API
async function generateHMAC(message, secret) {
  const encoder = new TextEncoder();
  const keyData = encoder.encode(secret);
  const messageData = encoder.encode(message);

  const key = await crypto.subtle.importKey(
    "raw",
    keyData,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );

  const signatureBuffer = await crypto.subtle.sign(
    "HMAC",
    key,
    messageData
  );

  // Conversion en hexadécimal
  const hashArray = Array.from(new Uint8Array(signatureBuffer));
  return hashArray.map(b => b.toString(16).padStart(2, "0")).join("");
}
