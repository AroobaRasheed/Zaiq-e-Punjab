import React, { useState, useEffect, useCallback } from "react";
import {
  getAuth,
  signInAnonymously,
  signInWithCustomToken,
  onAuthStateChanged,
} from "firebase/auth";
import { initializeApp } from "firebase/app";
import {
  getFirestore,
  doc,
  setDoc,
  getDoc,
  onSnapshot,
} from "firebase/firestore";

// --- Global Variables (Provided by Canvas) ---
const appId = typeof __app_id !== "undefined" ? __app_id : "default-app-id";
// FIX 1: Provide a valid, dummy Firebase config for local development to prevent crash.
const DUMMY_FIREBASE_CONFIG = {
  apiKey: "AIzaSyCvRiPsKhSGq9P6pt7vko-NyI7kixxO02A",
  authDomain: "zaiq-e-punjab-app.firebaseapp.com",
  projectId: "zaiq-e-punjab-app",
  storageBucket: "zaiq-e-punjab-app.firebasestorage.app",
  messagingSenderId: "987535494500",
  appId: "1:987535494500:web:47b64748f68f3a7b063e71",
  measurementId: "G-JKFVPSTYXR",
};
const firebaseConfig =
  typeof __firebase_config !== "undefined" &&
  Object.keys(JSON.parse(__firebase_config)).length > 0
    ? JSON.parse(__firebase_config)
    : DUMMY_FIREBASE_CONFIG; // Use dummy config for local testing

const initialAuthToken =
  typeof __initial_auth_token !== "undefined" ? __initial_auth_token : null;
//const apiKey = process.env.REACT_APP_GEMINI_API_KEY; // API Key for Gemini - TM1 MUST INSERT KEY HERE
const apiKey = "AIzaSyCisOkDqPfVCmOdL9HfBTMSVRK6pva1Q";
// --- INITIAL DATA & STRUCTURES ---
const INITIAL_PROFILE = {
  health_issues: [],
  allergies: [],
  fitness_goal: "maintain",
  activity_level: "moderate",
  age: 25,
  weight: 70,
};

// --- CORE JSON SCHEMA FOR AI OUTPUT ---
const RECIPE_SCHEMA = {
  type: "OBJECT",
  properties: {
    recipeName: { type: "STRING" },
    imagePrompt: {
      type: "STRING",
      description:
        "A detailed, descriptive prompt for generating a high-quality, authentic image of the finished 'Normal Punjabi Taste' dish. Must be visually appealing and focus on plating, garnish, and authenticity.",
    },
    normal: {
      type: "OBJECT",
      properties: {
        ingredients: { type: "ARRAY", items: { type: "STRING" } },
        instructions: { type: "ARRAY", items: { type: "STRING" } },
      },
    },
    healthy: {
      type: "OBJECT",
      properties: {
        ingredients: { type: "ARRAY", items: { type: "STRING" } },
        instructions: { type: "ARRAY", items: { type: "STRING" } },
      },
    },
    superDiet: {
      type: "OBJECT",
      properties: {
        ingredients: { type: "ARRAY", items: { type: "STRING" } },
        instructions: { type: "ARRAY", items: { type: "STRING" } },
      },
    },
  },
  required: ["recipeName", "imagePrompt", "normal", "healthy", "superDiet"],
};

// Helper function for exponential backoff (retry logic for API calls)
const fetchWithRetry = async (url, options, retries = 3) => {
  for (let i = 0; i < retries; i++) {
    try {
      const response = await fetch(url, options);
      // Added check for 401 specifically
      if (response.status === 401) {
        throw new Error(
          "API Key Error (401 Unauthorized). Please check the 'apiKey' variable."
        );
      }
      if (response.status === 429 && i < retries - 1) {
        const delay = Math.pow(2, i) * 1000 + Math.random() * 1000;
        console.warn(`Rate limit hit, retrying in ${delay / 1000}s...`);
        await new Promise((resolve) => setTimeout(resolve, delay));
        continue;
      }
      if (!response.ok)
        throw new Error(`HTTP error! status: ${response.status}`);
      return response;
    } catch (error) {
      if (i === retries - 1) throw error;
    }
  }
};

// --- NEW IMAGE GENERATION FUNCTION (TM1) ---
const generateImage = async (prompt) => {
  const apiUrl = `https://generativelanguage.googleapis.com/v1beta/models/imagen-4.0-generate-001:predict?key=${apiKey}`;
  const payload = {
    instances: {
      prompt: prompt,
    },
    parameters: {
      sampleCount: 1,
    },
  };

  try {
    const response = await fetchWithRetry(apiUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const result = await response.json();

    if (
      result.predictions &&
      result.predictions.length > 0 &&
      result.predictions[0].bytesBase64Encoded
    ) {
      return `data:image/png;base64,${result.predictions[0].bytesBase64Encoded}`;
    } else {
      console.error("Image generation failed:", result);
      return null;
    }
  } catch (e) {
    console.error("Image API call failed:", e);
    return null;
  }
};

const App = () => {
  const [profile, setProfile] = useState(INITIAL_PROFILE);
  const [db, setDb] = useState(null);
  const [auth, setAuth] = useState(null);
  const [userId, setUserId] = useState(null);
  const [isAuthReady, setIsAuthReady] = useState(false);

  const [dishInput, setDishInput] = useState("");
  const [recipeOutput, setRecipeOutput] = useState(null);
  const [imageURL, setImageURL] = useState(null); // NEW STATE FOR IMAGE
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);

  // --- 1. FIREBASE & AUTH SETUP (TM1) ---
  useEffect(() => {
    try {
      if (Object.keys(firebaseConfig).length === 0) {
        console.error("Firebase config is empty. Cannot initialize.");
        return;
      }
      const app = initializeApp(firebaseConfig);
      const firestore = getFirestore(app);
      const firebaseAuth = getAuth(app);
      setDb(firestore);
      setAuth(firebaseAuth);

      const unsubscribe = onAuthStateChanged(firebaseAuth, async (user) => {
        if (user) {
          setUserId(user.uid);
          setIsAuthReady(true);
          // Load existing profile after auth
          loadUserProfile(firestore, user.uid);
        } else {
          // Fallback to anonymous sign-in if no token is provided
          if (!initialAuthToken) {
            await signInAnonymously(firebaseAuth);
          }
        }
      });

      // Sign in with custom token if available
      const authenticate = async () => {
        if (initialAuthToken) {
          try {
            await signInWithCustomToken(firebaseAuth, initialAuthToken);
          } catch (e) {
            console.error(
              "Custom token sign-in failed. Signing in anonymously.",
              e
            );
            await signInAnonymously(firebaseAuth);
          }
        } else {
          // Wait for onAuthStateChanged to handle anonymous sign-in if token is missing
        }
      };
      authenticate();

      return () => unsubscribe();
    } catch (e) {
      console.error("Firebase initialization failed:", e);
    }
  }, []);

  // Function to load profile from Firestore
  const loadUserProfile = useCallback((firestore, uid) => {
    const profileRef = doc(
      firestore,
      "artifacts",
      appId,
      "users",
      uid,
      "profiles",
      "data"
    );
    onSnapshot(
      profileRef,
      (docSnap) => {
        if (docSnap.exists()) {
          const data = docSnap.data();
          setProfile((prev) => ({ ...prev, ...data }));
          console.log("Profile loaded from Firestore.");
        } else {
          console.log("No profile found, using initial state.");
        }
      },
      (err) => {
        console.error("Firestore listen error:", err);
      }
    );
  }, []);

  // --- FIRESTORE PROFILE HANDLER (TM1) ---
  const saveUserProfile = async () => {
    if (!db || !userId) {
      setError("Database connection or user authentication not ready.");
      return;
    }
    setLoading(true);
    setError(null);
    try {
      // Data is saved under the user's private path: /artifacts/{appId}/users/{userId}/profiles/data
      const profileRef = doc(
        db,
        "artifacts",
        appId,
        "users",
        userId,
        "profiles",
        "data"
      );
      await setDoc(
        profileRef,
        { ...profile, lastUpdated: new Date() },
        { merge: true }
      );
      alert("Profile saved successfully!");
    } catch (e) {
      setError("Error saving profile: " + e.message);
    } finally {
      setLoading(false);
    }
  };

  // --- GEMINI AI RECIPE GENERATOR (TM1's Core Logic) ---
  const generateRecipe = async () => {
    if (loading || !isAuthReady) return;
    if (!dishInput.trim()) {
      setError("Please enter a Punjabi dish name.");
      return;
    }
    // Check for API Key BEFORE making the call (Enhanced Check)
    if (!apiKey) {
      setError(
        "API Key Error: Please insert your Gemini API Key into the 'apiKey' variable at the top of the file (TM1's task)."
      );
      return;
    }

    setLoading(true);
    setRecipeOutput(null);
    setImageURL(null); // Reset image
    setError(null);

    // 1. Construct detailed prompt using user profile (TM1 task)
    // TM1: ENHANCE THIS PROMPT FOR AUTHENTICITY AND HEALTH LOGIC!
    const systemPrompt = `You are ZAIQ E PUNJAB, an expert AI chef specializing in authentic Punjabi cuisine and personalized dietary modifications. Your task is to generate a recipe for the requested dish and provide three versions based on the user's detailed health profile.

    User Profile:
    - Health Issues: ${profile.health_issues.join(", ") || "None"}
    - Allergies: ${profile.allergies.join(", ") || "None"}
    - Fitness Goal: ${profile.fitness_goal}
    - Age/Weight: ${profile.age} years, ${profile.weight} kg.

    Rules for Modification:
    1. Normal Punjabi Taste: Authentic ingredients, traditional preparation (ghee, full-fat dairy, etc.).
    2. Healthy Version: Reduce oil/ghee (e.g., use olive oil or minimal spray), use low-fat dairy, slightly reduce portion size, optimize spices for health (e.g., turmeric, ginger).
    3. Super-Diet Version: Must be very low-calorie, high-protein, use whole grains/alternatives (e.g., whole wheat/chickpea flour instead of maida), replace sugar with natural sweeteners (stevia/erythritol), and strictly avoid any of the user's listed Allergies or restrictive Health Issues.
    4. Image Prompt: Generate a detailed image description for the 'Normal Punjabi Taste' dish, focusing on presentation and plating.

    **CRITICAL:** Generate the response as a valid JSON object matching the provided schema.`;

    const userQuery = `Generate the recipe for "${dishInput}". The Healthy and Super-Diet versions MUST be modified based on the user's profile and the rules above.`;

    const apiUrl = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-preview-09-2025:generateContent?key=${apiKey}`;

    // Define payload for text generation (Fix applied in previous step)
    const payload = {
      contents: [{ parts: [{ text: userQuery }] }],
      systemInstruction: { parts: [{ text: systemPrompt }] },
      generationConfig: {
        responseMimeType: "application/json",
        responseSchema: RECIPE_SCHEMA,
      },
    };

    let parsedJson = null;

    try {
      // 1. Generate Recipe Text and Image Prompt
      const response = await fetchWithRetry(apiUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      const result = await response.json();
      const jsonText = result.candidates?.[0]?.content?.parts?.[0]?.text;

      if (!jsonText) {
        throw new Error(
          "AI did not return a valid structured recipe response."
        );
      }

      parsedJson = JSON.parse(jsonText);
      setRecipeOutput(parsedJson);

      // 2. Generate Image using the prompt from the text model
      if (parsedJson.imagePrompt) {
        const imagePrompt = `Hyperrealistic, food photography quality image of a perfectly plated, authentic Punjabi dish: ${parsedJson.imagePrompt}. Focus on rich colors, traditional plating, and steam/freshness.`;
        const url = await generateImage(imagePrompt);
        setImageURL(url);
      }
    } catch (e) {
      console.error("Recipe/Image generation failed:", e);
      // Display error clearly to the user, particularly 401 errors
      setError(
        "AI Generation Failed: " +
          e.message +
          ". Check API Key and network connection."
      );
    } finally {
      setLoading(false);
    }
  };

  // --- UI HANDLERS (TM3 & TM2) ---
  const handleProfileChange = (field, value) => {
    setProfile((prev) => ({ ...prev, [field]: value }));
  };

  const handleListChange = (listName, item) => {
    setProfile((prev) => {
      const currentList = prev[listName];
      if (currentList.includes(item)) {
        return { ...prev, [listName]: currentList.filter((i) => i !== item) };
      } else {
        return { ...prev, [listName]: [...currentList, item] };
      }
    });
  };

  // --- UI COMPONENTS ---
  // TM2/TM3: Style and logic for Checkbox components
  const Checkbox = ({ label, listName, value }) => (
    <div className="flex items-center space-x-2">
      <input
        type="checkbox"
        id={value}
        checked={profile[listName].includes(value)}
        onChange={() => handleListChange(listName, value)}
        className="form-checkbox h-4 w-4 text-yellow-500 bg-gray-700 border-gray-600 rounded focus:ring-yellow-500"
      />
      <label htmlFor={value} className="text-gray-300 text-sm">
        {label}
      </label>
    </div>
  );

  // TM2/TM3: Style and content display for Recipe Cards
  const RecipeCard = ({ title, data, color }) => (
    <div
      className={`p-4 rounded-xl shadow-lg border-t-4 ${color} bg-gray-800 h-full`}
    >
      <h3 className={`text-xl font-bold mb-3 ${color} uppercase`}>{title}</h3>
      <div className="space-y-4 text-gray-300">
        <div>
          <h4 className="font-semibold text-lg mb-1 text-gray-100">
            Ingredients
          </h4>
          <ul className="list-disc list-inside space-y-1 text-sm">
            {/* TM3: Ensure this mapping handles ingredient list correctly */}
            {data.ingredients.map((item, index) => (
              <li key={index}>{item}</li>
            ))}
          </ul>
        </div>
        <div>
          <h4 className="font-semibold text-lg mb-1 text-gray-100">
            Instructions
          </h4>
          <ol className="list-decimal list-inside space-y-1 text-sm">
            {/* TM3: Ensure this mapping handles instruction list correctly */}
            {data.instructions.map((item, index) => (
              <li key={index}>{item}</li>
            ))}
          </ol>
        </div>
      </div>
    </div>
  );

  // --- MAIN APP RENDER ---
  return (
    <div className="min-h-screen bg-gray-900 text-white font-inter p-6 flex flex-col items-center">
      <div className="w-full max-w-6xl">
        <header className="text-center mb-8 border-b border-yellow-600 pb-4">
          <h1 className="text-4xl font-extrabold text-yellow-500 tracking-wider">
            <i className="fa-solid fa-utensils mr-3"></i> ZAIQ E PUNJAB: AI
            Health Chef
          </h1>
          <p className="text-gray-400">
            Personalized Punjabi Recipes, Health-Awarely Modified
          </p>
          <p className="text-xs text-red-400 mt-2">
            Status:{" "}
            {loading
              ? "Processing..."
              : isAuthReady
              ? "Connected (User ID: " + userId + ")"
              : "Connecting..."}
          </p>
        </header>

        {/* PROFILE SETUP SECTION */}
        <div className="bg-gray-800 p-6 rounded-xl shadow-2xl mb-8 border border-gray-700">
          <h2 className="text-2xl font-semibold text-yellow-500 mb-4 flex items-center">
            <i className="fa-solid fa-user-gear mr-2"></i> 1. Health Profile &
            Goals
          </h2>
          <div className="grid md:grid-cols-4 gap-6">
            {/* Column 1: Core Stats */}
            <div className="space-y-3">
              <label className="block text-sm font-medium text-gray-400">
                Age / Weight
              </label>
              <input
                type="number"
                value={profile.age}
                onChange={(e) =>
                  handleProfileChange("age", parseInt(e.target.value) || 0)
                }
                className="w-full p-2 bg-gray-700 border border-gray-600 rounded text-gray-100"
                placeholder="Age"
              />
              <input
                type="number"
                value={profile.weight}
                onChange={(e) =>
                  handleProfileChange("weight", parseInt(e.target.value) || 0)
                }
                className="w-full p-2 bg-gray-700 border border-gray-600 rounded text-gray-100"
                placeholder="Weight (kg)"
              />
              <label className="block text-sm font-medium text-gray-400 pt-2">
                Fitness Goal
              </label>
              <select
                value={profile.fitness_goal}
                onChange={(e) =>
                  handleProfileChange("fitness_goal", e.target.value)
                }
                className="w-full p-2 bg-gray-700 border border-gray-600 rounded text-gray-100"
              >
                <option value="maintain">Maintain Weight</option>
                <option value="lose_weight">
                  Lose Weight (Calorie Deficit)
                </option>
                <option value="gain_weight">
                  Gain Muscle/Weight (High Protein)
                </option>
              </select>
            </div>

            {/* Column 2: Health Issues */}
            <div className="space-y-2">
              <label className="block text-sm font-medium text-red-400">
                Critical Health Issues
              </label>
              <Checkbox
                label="Diabetes"
                listName="health_issues"
                value="diabetes"
              />
              <Checkbox
                label="PCOS/Hormonal"
                listName="health_issues"
                value="pcos"
              />
              <Checkbox
                label="High BP / Heart"
                listName="health_issues"
                value="heart_issues"
              />
              <Checkbox
                label="Fatty Liver"
                listName="health_issues"
                value="fatty_liver"
              />
              <Checkbox
                label="Kidney Patient (Low Salt)"
                listName="health_issues"
                value="kidney_low_salt"
              />
            </div>

            {/* Column 3: Allergies */}
            <div className="space-y-2">
              <label className="block text-sm font-medium text-red-400">
                Allergies to Avoid
              </label>
              <Checkbox
                label="Gluten / Maida"
                listName="allergies"
                value="gluten"
              />
              <Checkbox
                label="Dairy / Milk"
                listName="allergies"
                value="dairy"
              />
              <Checkbox
                label="Nuts / Peanuts"
                listName="allergies"
                value="nuts"
              />
              <Checkbox label="Seafood" listName="allergies" value="seafood" />
              <Checkbox label="Eggs" listName="allergies" value="eggs" />
            </div>

            {/* Column 4: Save */}
            <div className="flex flex-col justify-between">
              <div className="text-sm text-gray-400">
                <p>
                  Ensure your profile is accurate. This data guides the AI's
                  recipe modification.
                </p>
                <p className="mt-2">
                  Current Issues: {profile.health_issues.join(", ")}
                </p>
                <p>Current Allergies: {profile.allergies.join(", ")}</p>
              </div>
              <button
                onClick={saveUserProfile}
                disabled={loading || !isAuthReady}
                className="w-full py-3 bg-green-600 hover:bg-green-700 rounded-lg text-lg font-semibold transition duration-200 disabled:bg-gray-600"
              >
                {loading ? "Saving..." : "Save Profile"}
              </button>
            </div>
          </div>
        </div>

        {/* RECIPE GENERATOR SECTION */}
        <div className="bg-gray-800 p-6 rounded-xl shadow-2xl mb-8 border border-gray-700">
          <h2 className="text-2xl font-semibold text-yellow-500 mb-4 flex items-center">
            <i className="fa-solid fa-kitchen-set mr-2"></i> 2. Generate Your
            Punjabi Dish
          </h2>
          <div className="flex space-x-4 mb-4">
            <input
              type="text"
              value={dishInput}
              onChange={(e) => setDishInput(e.target.value)}
              className="grow p-3 bg-gray-700 border border-gray-600 rounded-lg text-lg text-gray-100"
              placeholder="E.g., Sarson da Saag, Paratha, Kheer, Chole Bhature..."
              disabled={loading}
            />
            <button
              onClick={generateRecipe}
              disabled={loading || !isAuthReady || profile.age === 0}
              className="w-64 py-3 bg-yellow-600 hover:bg-yellow-700 rounded-lg text-lg font-semibold transition duration-200 disabled:bg-gray-600"
            >
              {loading ? "AI Cooking..." : "Generate 3 Versions"}
            </button>
          </div>

          {error && (
            <div className="p-3 bg-red-800 text-red-200 rounded-lg mb-4">
              <p>Error: {error}</p>
            </div>
          )}

          {/* IMAGE OUTPUT (TM2/TM3) */}
          {recipeOutput && (
            <div className="mt-8 mb-8">
              <h3 className="text-3xl font-extrabold text-yellow-500 mb-6 text-center">
                {recipeOutput.recipeName || dishInput}
              </h3>
              <div className="flex justify-center">
                {imageURL ? (
                  <img
                    src={imageURL}
                    alt={recipeOutput.recipeName || dishInput}
                    className="w-full max-w-lg h-96 object-cover rounded-lg shadow-xl border-4 border-yellow-600"
                  />
                ) : (
                  <div className="w-full max-w-lg h-96 bg-gray-700 rounded-lg flex flex-col items-center justify-center text-gray-400">
                    <i className="fa-solid fa-image text-5xl mb-3"></i>
                    {loading
                      ? "Generating Dish Image..."
                      : "Image is cooking..."}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* RECIPE OUTPUT VIEW (TM3 & TM2) */}
          {recipeOutput && (
            <div className="mt-8">
              <h3 className="text-xl font-bold text-gray-400 mb-4 text-center">
                Health-Aware Recipes:
              </h3>
              <div className="grid md:grid-cols-3 gap-6">
                <RecipeCard
                  title="1. Normal Punjabi Taste"
                  data={recipeOutput.normal}
                  color="border-yellow-500 text-yellow-500"
                />
                <RecipeCard
                  title="2. Healthy Version (Optimized)"
                  data={recipeOutput.healthy}
                  color="border-green-500 text-green-500"
                />
                <RecipeCard
                  title="3. Super-Diet Version (High-Protein/Low-Calorie)"
                  data={recipeOutput.superDiet}
                  color="border-blue-500 text-blue-500"
                />
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default App;
