import { LightningElement, track } from 'lwc';
import { hasSession } from 'c/gameSession';

export default class MGameApp extends LightningElement {
    @track showLogin = true;

    connectedCallback() {
        // If a valid session already exists in sessionStorage (e.g. after a
        // page reload), skip the login screen and go straight to the game.
        if (hasSession()) {
            this.showLogin = false;
        }
    }

    handleLoginSuccess() {
        // Session data is already written to sessionStorage by mLogin.
        // Just flip the view to mount mGame.
        this.showLogin = false;
    }

    handleLogout() {
        // Session already cleared by mGame — just flip back to login.
        this.showLogin = true;
    }
}
