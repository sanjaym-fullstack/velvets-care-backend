const { JWT } = require('google-auth-library');
require('dotenv/config');

// Two mobile apps share this backend, each with its own Firebase project:
//   - USER   -> velvets-care-customer  (FIREBASE_*_USER)
//   - DOCTOR -> velvets-care-doctor   (FIREBASE_*_DOCTOR)
// Pick the right service account / project per recipient role.
const APP = { USER: 'USER', DOCTOR: 'DOCTOR' };

const normalizeKey = (key) => (key || '').replace(/\\n/g, '\n');

const suffixFor = (app) => ((app || APP.USER).toUpperCase() === APP.DOCTOR ? '_DOCTOR' : '_USER');

class FirebaseAuthClient {
    constructor({ email, key } = {}) {
        this.client = new JWT({
            email,
            key: normalizeKey(key),
            scopes: ['https://www.googleapis.com/auth/firebase.messaging'],
        });

        this.accessToken = null;
        this.tokenExpiry = null;
        this.tokenFetchPromise = null;
    }

    async getAccessToken() {
        const now = Date.now();

        if (this.accessToken && this.tokenExpiry && now < this.tokenExpiry - 5 * 60 * 1000) {
            return this.accessToken;
        }

        if (this.tokenFetchPromise) {
            return this.tokenFetchPromise;
        }

        this.tokenFetchPromise = this.fetchNewToken();

        try {
            return await this.tokenFetchPromise;
        } finally {
            this.tokenFetchPromise = null;
        }
    }

    async fetchNewToken() {
        const { token, res } = await this.client.getAccessToken();
        if (!token) throw new Error('Failed to obtain Firebase access token');

        this.accessToken = token;
        this.tokenExpiry = Date.now() + ((res?.data?.expires_in ?? 3600) * 1000);

        return token;
    }

    invalidateToken() {
        this.accessToken = null;
        this.tokenExpiry = null;
        this.tokenFetchPromise = null;
    }
}

const clients = {};

const getFirebaseClient = (app = APP.USER) => {
    const suffix = suffixFor(app);
    if (!clients[suffix]) {
        clients[suffix] = new FirebaseAuthClient({
            email: process.env[`FIREBASE_SERVICE_ACCOUNT_EMAIL${suffix}`],
            key: process.env[`FIREBASE_PRIVATE_KEY${suffix}`],
        });
    }
    return clients[suffix];
};

const getProjectId = (app = APP.USER) => process.env[`FIREBASE_PROJECT_ID${suffixFor(app)}`];

// Backwards-compatible default (USER app) for existing imports.
const firebaseAuthClient = getFirebaseClient(APP.USER);
const FIREBASE_PROJECT_ID = getProjectId(APP.USER);

module.exports = {
    firebaseAuthClient,
    FIREBASE_PROJECT_ID,
    getFirebaseClient,
    getProjectId,
    APP,
};