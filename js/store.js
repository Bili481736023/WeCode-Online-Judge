export const store = {
    currentUser: null,
    problems: [],
    submissions: [],
    tags: [],
    settings: null,

    setUser(user) {
        this.currentUser = user;
    },

    clearUser() {
        this.currentUser = null;
    },

    isLoggedIn() {
        return !!this.currentUser;
    },

    isAdmin() {
        return !!(this.currentUser && this.currentUser.isAdmin);
    },

    setSettings(settings) {
        this.settings = settings || null;
    },

    featureOn(key) {
        if (!this.settings || !this.settings.features) return true;
        return this.settings.features[key] !== false;
    },
};