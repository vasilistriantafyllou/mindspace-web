// Mind Space settings for your own hosting. Leave a key empty to hide that service.
// The address of this page (e.g. https://3d360.space/mind/ or http://localhost:8000/) is the "redirect URI" each service asks for.
window.MINDSPACE_CONFIG = {
  // Which edition this copy is: "all" = everything unlocked (your own web copy),
  // "store" = free with Pro bought in the app store (Mac, Windows, iPhone, Android, Quest builds), "free" = free only (Linux).
  EDITION: "all",

  // Dropbox: https://www.dropbox.com/developers/apps → Create app → Scoped access → App folder.
  //   Permissions: files.metadata.read, files.content.read, files.content.write. Add this page under OAuth 2 › Redirect URIs.
  DROPBOX_APP_KEY: "dmvryqvrb34llem",

  // Google Drive: https://console.cloud.google.com → APIs & Services → enable "Google Drive API",
  //   then Credentials → Create OAuth client ID → Web application, and add this site under "Authorized JavaScript origins".
  //   Maps go in a "Mind space" folder in My Drive (scope drive.file: the app sees only files it made).
  GOOGLE_CLIENT_ID: "980937676822-easm6kger6tt16690asglbok2qbsddlo.apps.googleusercontent.com",

  // OneDrive: https://entra.microsoft.com → App registrations → New registration,
  //   "Accounts in any organizational directory and personal Microsoft accounts",
  //   Redirect URI platform "Single-page application" = this page. API permissions: Microsoft Graph › Files.ReadWrite.AppFolder.
  //   Maps go in OneDrive/Apps/<your app name>.
  ONEDRIVE_CLIENT_ID: "",

  // Shared maps, live with other people: the address of your sharing service (the "collab" folder, on Cloudflare).
  //   Leave empty to hide sharing. See docs/setup-dropbox-and-cloudflare.md.
  COLLAB_URL: "",
  // Where shared-map links open for people without the app: your private web copy (behind Cloudflare Access).
  SHARE_PAGE: "https://mindspace.mindspace-collab.workers.dev/"
};
