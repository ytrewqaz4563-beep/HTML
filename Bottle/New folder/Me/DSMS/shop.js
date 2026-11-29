// ==========================================================================
// 1. ELEMENT SELECTORS
// ==========================================================================
const homeView = document.getElementById("home-view");
const dashboardView = document.getElementById("dashboard-view");
const loginCard = document.getElementById("login-card");
const signinCard = document.getElementById("signin-card");

const loginFormBtn = document.getElementById("btn-log");
const homeNavBtn = document.getElementById("nav-home");
const registerNavBtn = document.getElementById("signin");
const loginNavBtn = document.querySelector(".login");

// ==========================================================================
// 2. INTERACTION LOGIC (THE TRAFFIC CONTROLLER)
// ==========================================================================

// A. Click "Login" button inside the form box -> Go to Dashboard
if (loginFormBtn) {
    loginFormBtn.addEventListener('click', (e) => {
        
        // Hide everything else
        homeView.classList.remove("active-view");
        loginCard.classList.remove("active");
        signinCard.classList.remove("active");
        
        // Show Dashboard
        dashboardView.classList.add("active-view");
    });
}

// B. Click "Home" in the Navigation Bar -> Go back to Welcome Screen
if (homeNavBtn) {
    homeNavBtn.addEventListener('click', () => {
        dashboardView.classList.remove("active-view");
        loginCard.classList.remove("active");
        signinCard.classList.remove("active");
        
        homeView.classList.add("active-view");
    });
}

// C. Click "Login" in Top Right -> Show Login Card Form
if (loginNavBtn) {
    loginNavBtn.addEventListener('click', () => {
        homeView.classList.remove("active-view");
        dashboardView.classList.remove("active-view");
        signinCard.classList.remove("active");
        
        loginCard.classList.add("active");
    });
}

// D. Click "Sign up" in Top Right -> Show Registration Card Form
if (registerNavBtn) {
    registerNavBtn.addEventListener('click', () => {
        homeView.classList.remove("active-view");
        dashboardView.classList.remove("active-view");
        loginCard.classList.remove("active");
        
        signinCard.classList.add("active");
    });
}
// ==========================================================================
// 3. URL CHECKER (Ili kufungua Dashboard baada ya PHP ku-verify kutoka MariaDB)
// ==========================================================================
// ==========================================================================
// KUKAGUA URL KILA UKURASA UNAPOFUNGUZWA
// ==========================================================================
// ==========================================================================
// KUKAGUA URL KILA UKURASA UNAPOFUNGUZWA (WEKA CHINI KABISA YA SHOP.JS)
// ==========================================================================
// ==========================================================================
// KUKAGUA URL KILA UKURASA UNAPOFUNGUZWA
// ==========================================================================
window.addEventListener('DOMContentLoaded', () => {
    try {
        const urlParams = new URLSearchParams(window.location.search);
        
        // Angalia kama URL ina sifa ya login=success
        if (urlParams.get('login') === 'success') {
            const home = document.getElementById("home-view");
            const allbtns = document.querySelector(".btns");
            const dash = document.getElementById("dashboard-view");
            const loginC = document.getElementById("login-card");
            const signinC = document.getElementById("signin-card");
            const message = document.getElementById("message");
            
            // 🔥 SULUHISHO: Tunasoma jina halisi lililopo kwenye URL sasa hivi
            const usernameFromUrl = urlParams.get('user') || "User";

            // Ondoa screen ya nyumbani na fomu zilizopo
            if (home) home.classList.remove("active-view");
            if (signinC) signinC.classList.remove("active");
            
            if (loginC) {
                loginC.classList.remove("active");
                if (allbtns) allbtns.classList.add("active");
                
                // 🔥 SULUHISHO: Tunaandika ujumbe wa ukaribisho na jina lako halisi
                if (message) {
                    message.innerText = "Welcome back, " + usernameFromUrl;
                }
            }
            
            // Washa dashboard yako
            if (dash) {
                dash.classList.add("active-view");
                console.log("Dashboard imewashwa kikamilifu!");
            } else {
                console.error("JavaScript haikuweza kupata HTML yenye id='dashboard-view'");
            }
        }
    } catch (error) {
        console.error("Kuna hitilafu kwenye JavaScript: ", error);
    }
});