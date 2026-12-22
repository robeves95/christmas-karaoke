#!/usr/bin/env bash
# Deploys Christmas Karaoke to Google Cloud and puts it on karaoke.fordycechristmas.app. Safe to re-run.
#   ./deploy/deploy.sh                            (first time: sets everything up, then deploys)
#   ADMIN_PASSWORD='my pass' ./deploy/deploy.sh   (sets or changes the host password)
#   DEPLOY_ONLY=1 ./deploy/deploy.sh              (just ships the code: used by GitHub Actions)
#   DOMAIN= ./deploy/deploy.sh                    (no custom domain: use the run.app address)
#
# It lives beside Race Night, Traitors and Bongo Bingo in the same project but shares nothing with them:
# its own Cloud Run service, service accounts, secrets and YouTube key, and its own Firestore
# collections (prefix ck_).
set -euo pipefail

PROJECT="${PROJECT:-race-night-app}"
# europe-west1 (Belgium), not london: Cloud Run can only attach a custom domain in some regions,
# and europe-west2 is not one of them.
REGION="${REGION:-europe-west1}"
SERVICE="${SERVICE:-christmas-karaoke}"
DOMAIN="${DOMAIN-karaoke.fordycechristmas.app}"
SA_NAME="${SA_NAME:-karaoke-run}"
SA="${SA_NAME}@${PROJECT}.iam.gserviceaccount.com"
BUILD_SA="${SA_NAME}-build@${PROJECT}.iam.gserviceaccount.com"
cd "$(dirname "$0")/.."

g() { gcloud --project "$PROJECT" --quiet "$@"; }
# A brand-new service account takes a few seconds to be known everywhere, so the first
# attempt to give it a role can fail with "does not exist". Try again for up to a minute.
retry() {
  local n
  for n in 1 2 3 4 5 6; do
    "$@" 2>/dev/null && return 0
    sleep 10
  done
  "$@"
}

if [ -z "${DEPLOY_ONLY:-}" ]; then
echo "==> Enabling APIs"
g services enable run.googleapis.com cloudbuild.googleapis.com artifactregistry.googleapis.com \
  secretmanager.googleapis.com firestore.googleapis.com storage.googleapis.com dns.googleapis.com \
  youtube.googleapis.com apikeys.googleapis.com

echo "==> Firestore (the project's existing (default) database, collections prefixed ck_)"
g firestore databases describe --database='(default)' >/dev/null 2>&1 || \
  g firestore databases create --database='(default)' --location=europe-west2 --type=firestore-native

echo "==> Runtime service account"
g iam service-accounts describe "$SA" >/dev/null 2>&1 || \
  g iam service-accounts create "$SA_NAME" --display-name="Christmas Karaoke (Cloud Run)"
retry g projects add-iam-policy-binding "$PROJECT" --member="serviceAccount:$SA" --role=roles/datastore.user --condition=None >/dev/null

echo "==> Build service account (Cloud Build)"
g iam service-accounts describe "$BUILD_SA" >/dev/null 2>&1 || \
  g iam service-accounts create "${SA_NAME}-build" --display-name="Christmas Karaoke (Cloud Build)"
for role in roles/run.builder roles/logging.logWriter; do
  retry g projects add-iam-policy-binding "$PROJECT" --member="serviceAccount:$BUILD_SA" --role="$role" --condition=None >/dev/null
done
for acct in "$BUILD_SA" "$SA"; do
  g iam service-accounts add-iam-policy-binding "$acct" --member="user:$(gcloud config get-value account 2>/dev/null)" --role=roles/iam.serviceAccountUser >/dev/null 2>&1 || true
done

echo "==> Secrets"
secret() { # name value-if-new
  if ! g secrets describe "$1" >/dev/null 2>&1; then
    g secrets create "$1" --replication-policy=automatic >/dev/null
    printf '%s' "$2" | g secrets versions add "$1" --data-file=- >/dev/null
    echo "    created $1"
  fi
  g secrets add-iam-policy-binding "$1" --member="serviceAccount:$SA" --role=roles/secretmanager.secretAccessor >/dev/null
}
secret ck-session-secret "$(openssl rand -hex 32)"
if [ -n "${ADMIN_PASSWORD:-}" ]; then
  g secrets describe ck-admin-password >/dev/null 2>&1 && printf '%s' "$ADMIN_PASSWORD" | g secrets versions add ck-admin-password --data-file=- >/dev/null
fi
secret ck-admin-password "${ADMIN_PASSWORD:-$(openssl rand -base64 18 | tr -dc 'a-zA-Z0-9' | head -c 14)}"

echo "==> YouTube search key (can only be used for the YouTube Data API)"
if ! g secrets describe ck-youtube-key >/dev/null 2>&1; then
  g services api-keys describe christmas-karaoke >/dev/null 2>&1 || \
    g services api-keys create --key-id=christmas-karaoke --display-name="Christmas Karaoke (YouTube search)" \
      --api-target=service=youtube.googleapis.com >/dev/null
  YT_KEY=$(g services api-keys get-key-string christmas-karaoke --format='value(keyString)')
  [ -n "$YT_KEY" ] || { echo "    !! Could not read the new API key. Run this script again."; exit 1; }
  secret ck-youtube-key "$YT_KEY"
else
  secret ck-youtube-key unused # already there: just makes sure the service may read it
fi

fi

echo "==> Building and deploying Cloud Run service (scales to zero)"
# One instance at most: the phones and the TV are kept in step from that instance's memory.
ENVS="FIRESTORE_PREFIX=ck_"
[ -n "$DOMAIN" ] && ENVS="$ENVS,PUBLIC_URL=https://$DOMAIN"
deploy() { g run deploy "$SERVICE" --source . --region "$REGION" \
  --service-account "$SA" \
  --build-service-account "projects/$PROJECT/serviceAccounts/$BUILD_SA" \
  --allow-unauthenticated --no-invoker-iam-check \
  --min-instances 0 --max-instances 1 \
  --concurrency 500 --cpu 1 --memory 512Mi --timeout 3600 --cpu-boost --no-cpu-throttling \
  --set-env-vars "$ENVS" \
  --set-secrets "ADMIN_PASSWORD=ck-admin-password:latest,SESSION_SECRET=ck-session-secret:latest,YOUTUBE_API_KEY=ck-youtube-key:latest"; }
# New service accounts can take a minute to get their permissions, so a first deploy may need a retry.
if ! deploy; then
  [ -z "${DEPLOY_ONLY:-}" ] || exit 1
  echo "    retrying in 60s (new permissions settling)"
  sleep 60
  deploy
fi

URL=$(g run services describe "$SERVICE" --region "$REGION" --format='value(status.url)')

if [ -z "${DEPLOY_ONLY:-}" ] && [ -n "$DOMAIN" ]; then
  echo "==> Custom domain $DOMAIN"
  if g beta run domain-mappings describe --domain "$DOMAIN" --region "$REGION" >/dev/null 2>&1; then
    echo "    already mapped"
  elif ! g beta run domain-mappings create --service "$SERVICE" --domain "$DOMAIN" --region "$REGION"; then
    echo "    !! Could not map $DOMAIN. If it says the domain is not verified, run:"
    echo "         gcloud domains verify ${DOMAIN#*.}"
    echo "       with the Google account that owns the domain, then run this script again."
  fi
  # The DNS record: karaoke -> Google's front door. Only this one name is touched.
  PARENT="${DOMAIN#*.}"
  ZONE=$(g dns managed-zones list --filter="dnsName=$PARENT." --format='value(name)' 2>/dev/null | head -n1 || true)
  if [ -n "$ZONE" ]; then
    if g dns record-sets describe "$DOMAIN." --zone "$ZONE" --type CNAME >/dev/null 2>&1; then
      echo "    DNS record already there"
    else
      g dns record-sets create "$DOMAIN." --zone "$ZONE" --type CNAME --ttl 300 --rrdatas ghs.googlehosted.com. && echo "    DNS record created in zone $ZONE"
    fi
  else
    echo "    !! No Cloud DNS zone for $PARENT in this project. Wherever its DNS is hosted, add:"
    echo "         ${DOMAIN%%.*}   CNAME   ghs.googlehosted.com."
  fi
  echo "    Google now issues the HTTPS certificate. That takes 15 minutes to an hour the first time;"
  echo "    until then https://$DOMAIN will not load. Check with:"
  echo "      gcloud beta run domain-mappings describe --domain $DOMAIN --region $REGION --project $PROJECT"
fi

SITE="$URL"; [ -n "$DOMAIN" ] && SITE="https://$DOMAIN"
echo
echo "Christmas Karaoke is live:"
echo "  Singers    : $SITE   (the QR code on the TV opens this)"
echo "  TV display : $SITE/display"
echo "  Host       : $SITE/admin"
echo "  Posters    : $SITE/poster"
echo "  Direct     : $URL"
echo "Host password: gcloud secrets versions access latest --secret=ck-admin-password --project $PROJECT"
