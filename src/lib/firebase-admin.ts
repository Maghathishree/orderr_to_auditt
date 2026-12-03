export const adminAuth = {
  verifyIdToken: async (token: string) => {
    return { uid: 'preview-user-uid', email: 'owner@kaveri.com' };
  },
};
