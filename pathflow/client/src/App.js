import React, { useState, createContext, useContext, useEffect } from "react";
import RoadmapsPage from "./components/roadmap/RoadmapsPage";
import { BrowserRouter as Router, Routes, Route, Link, useNavigate } from "react-router-dom";
import authService from "./services/authService";
import Profile from "./components/Profile";
import Settings from "./components/Settings";

// Global Context for state management
const AppContext = createContext();

// Custom hook to use the context
const useAppContext = () => {
  const context = useContext(AppContext);
  if (!context) {
    throw new Error("useAppContext must be used within AppContextProvider");
  }
  return context;
};

// Context Provider Component
const AppContextProvider = ({ children }) => {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  // Use empty string to leverage proxy configuration (package.json proxy: "http://localhost:5000")
  const [apiUrl] = useState(process.env.REACT_APP_API_URL || "");
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [currentUser, setCurrentUser] = useState(null);

  // Initialize authentication state from localStorage
  useEffect(() => {
    const initAuth = () => {
      if (authService.isAuthenticated()) {
        setIsAuthenticated(true);
        setCurrentUser(authService.getCurrentUser());
      }
    };
    initAuth();
  }, []);

  const login = async (usernameOrEmail, password) => {
    try {
      setLoading(true);
      const response = await authService.login({ usernameOrEmail, password });
      setIsAuthenticated(true);
      setCurrentUser(response.user);
      return { success: true, user: response.user };
    } catch (error) {
      return { success: false, error: error.message };
    } finally {
      setLoading(false);
    }
  };

  const register = async (userData) => {
    try {
      setLoading(true);
      const response = await authService.register(userData);
      setIsAuthenticated(true);
      setCurrentUser(response.user);
      return { success: true, user: response.user };
    } catch (error) {
      return { success: false, error: error.message };
    } finally {
      setLoading(false);
    }
  };

  const logout = async () => {
    try {
      await authService.logout();
      setIsAuthenticated(false);
      setCurrentUser(null);
    } catch (error) {
      console.error('Logout error:', error);
      // Still logout locally even if server request fails
      setIsAuthenticated(false);
      setCurrentUser(null);
    }
  };

  const value = {
    loading,
    setLoading,
    error,
    setError,
    apiUrl,
    isAuthenticated,
    currentUser,
    login,
    register,
    logout,
  };

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
};

// Error Boundary Component
class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error) {
    return { hasError: true, error };
  }

  componentDidCatch(error, errorInfo) {
    console.error("Error caught by boundary:", error, errorInfo);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div style={{
          padding: "40px",
          textAlign: "center",
          fontFamily: "Arial, sans-serif"
        }}>
          <h2 style={{ color: "#dc3545" }}>🚨 Something went wrong!</h2>
          <p style={{ color: "#666", marginBottom: "20px" }}>
            {this.state.error?.message || "An unexpected error occurred"}
          </p>
          <button
            onClick={() => window.location.reload()}
            style={{
              padding: "10px 20px",
              backgroundColor: "#3c1a6b",
              color: "white",
              border: "none",
              borderRadius: "6px",
              cursor: "pointer"
            }}
          >
            🔄 Reload Page
          </button>
        </div>
      );
    }

    return this.props.children;
  }
}

// Sign In Component
const SignIn = () => {
  const { login, register } = useAppContext();
  const [isLogin, setIsLogin] = useState(true);
  const [formData, setFormData] = useState({
    usernameOrEmail: "",
    password: "",
    username: "",
    email: "",
    name: "",
    confirmPassword: ""
  });
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const handleInputChange = (e) => {
    setFormData({
      ...formData,
      [e.target.name]: e.target.value
    });
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError("");
    setLoading(true);

    try {
      let result;
      
      if (isLogin) {
        result = await login(formData.usernameOrEmail, formData.password);
      } else {
        // Validate passwords match
        if (formData.password !== formData.confirmPassword) {
          setError("Passwords don't match");
          setLoading(false);
          return;
        }
        
        result = await register({
          username: formData.username,
          email: formData.email,
          password: formData.password,
          name: formData.name
        });
      }

      if (!result.success) {
        setError(result.error);
      }
    } catch (error) {
      setError(error.message || "An error occurred");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div style={{
      minHeight: "100vh",
      display: "flex",
      alignItems: "center",
      justifyContent: "center",
      background: "radial-gradient(ellipse at center, #0a0a1a 0%, #0f0a1f 50%, #000000 100%)",

    }}>
      <div style={{
        width: "100%",
        maxWidth: "400px",
        backgroundColor: "rgba(0, 0, 0, 0.8)",
        padding: "3rem",
        borderRadius: "20px",
        boxShadow: "0 10px 40px rgba(0, 0, 0, 0.6), 0 0 50px rgba(60,26,107, 0.3)",
        border: "1px solid rgba(60,26,107, 0.4)"
      }}>
        {/* Header */}
        <div style={{ textAlign: "center", marginBottom: "2rem" }}>
          <h1 style={{
            color: "white",
            fontSize: "2.5rem",
            margin: "0 0 0.5rem 0",
            textShadow: "0 0 20px rgba(60,26,107, 0.8)",
            fontFamily: "'Poppins', sans-serif"
          }}>
            🎯 SkillPath AI
          </h1>
          <p style={{
            color: "#a0a0a0",
            margin: 0,
            fontSize: "1.1rem"
          }}>
            AI-Powered Learning Path Generator
          </p>
        </div>

        {/* Mode Toggle */}
        <div style={{ textAlign: "center", marginBottom: "2rem" }}>
          <div style={{
            display: "inline-flex",
            backgroundColor: "rgba(60,26,107, 0.2)",
            borderRadius: "25px",
            padding: "4px",
            border: "1px solid rgba(60,26,107, 0.3)"
          }}>
            <button
              type="button"
              onClick={() => setIsLogin(true)}
              style={{
                padding: "8px 20px",
                backgroundColor: isLogin ? "#3c1a6b" : "transparent",
                color: "white",
                border: "none",
                borderRadius: "20px",
                cursor: "pointer",
                fontSize: "0.9rem",
                transition: "all 0.3s ease"
              }}
            >
              Sign In
            </button>
            <button
              type="button"
              onClick={() => setIsLogin(false)}
              style={{
                padding: "8px 20px",
                backgroundColor: !isLogin ? "#3c1a6b" : "transparent",
                color: "white",
                border: "none",
                borderRadius: "20px",
                cursor: "pointer",
                fontSize: "0.9rem",
                transition: "all 0.3s ease"
              }}
            >
              Sign Up
            </button>
          </div>
        </div>

        {/* Authentication Form */}
        <form onSubmit={handleSubmit} style={{ marginBottom: "1.5rem" }}>
          {/* Login Form */}
          {isLogin ? (
            <>
              <div style={{ marginBottom: "1.5rem" }}>
                <label style={{
                  display: "block",
                  color: "white",
                  marginBottom: "0.5rem",
                  fontWeight: "bold"
                }}>
                  Username or Email
                </label>
                <input
                  type="text"
                  name="usernameOrEmail"
                  value={formData.usernameOrEmail}
                  onChange={handleInputChange}
                  placeholder="Enter your username or email"
                  required
                  disabled={loading}
                  style={{
                    width: "100%",
                    padding: "12px 16px",
                    borderRadius: "10px",
                    border: "1px solid rgba(60,26,107, 0.5)",
                    backgroundColor: "rgba(0, 0, 0, 0.7)",
                    color: "white",
                    fontSize: "1rem",
                    boxSizing: "border-box",
                    transition: "border-color 0.3s ease"
                  }}
                  onFocus={(e) => e.target.style.borderColor = "#3c1a6b"}
                  onBlur={(e) => e.target.style.borderColor = "rgba(60,26,107, 0.5)"}
                />
              </div>

              <div style={{ marginBottom: "1.5rem" }}>
                <label style={{
                  display: "block",
                  color: "white",
                  marginBottom: "0.5rem",
                  fontWeight: "bold"
                }}>
                  Password
                </label>
                <input
                  type="password"
                  name="password"
                  value={formData.password}
                  onChange={handleInputChange}
                  placeholder="Enter your password"
                  required
                  disabled={loading}
                  style={{
                    width: "100%",
                    padding: "12px 16px",
                    borderRadius: "10px",
                    border: "1px solid rgba(60,26,107, 0.5)",
                    backgroundColor: "rgba(0, 0, 0, 0.7)",
                    color: "white",
                    fontSize: "1rem",
                    boxSizing: "border-box",
                    transition: "border-color 0.3s ease"
                  }}
                  onFocus={(e) => e.target.style.borderColor = "#3c1a6b"}
                  onBlur={(e) => e.target.style.borderColor = "rgba(60,26,107, 0.5)"}
                />
              </div>
            </>
          ) : (
            /* Registration Form */
            <>
              <div style={{ marginBottom: "1.5rem" }}>
                <label style={{
                  display: "block",
                  color: "white",
                  marginBottom: "0.5rem",
                  fontWeight: "bold"
                }}>
                  Full Name
                </label>
                <input
                  type="text"
                  name="name"
                  value={formData.name}
                  onChange={handleInputChange}
                  placeholder="Enter your full name"
                  required
                  disabled={loading}
                  style={{
                    width: "100%",
                    padding: "12px 16px",
                    borderRadius: "10px",
                    border: "1px solid rgba(60,26,107, 0.5)",
                    backgroundColor: "rgba(0, 0, 0, 0.7)",
                    color: "white",
                    fontSize: "1rem",
                    boxSizing: "border-box",
                    transition: "border-color 0.3s ease"
                  }}
                  onFocus={(e) => e.target.style.borderColor = "#3c1a6b"}
                  onBlur={(e) => e.target.style.borderColor = "rgba(60,26,107, 0.5)"}
                />
              </div>

              <div style={{ marginBottom: "1.5rem" }}>
                <label style={{
                  display: "block",
                  color: "white",
                  marginBottom: "0.5rem",
                  fontWeight: "bold"
                }}>
                  Username
                </label>
                <input
                  type="text"
                  name="username"
                  value={formData.username}
                  onChange={handleInputChange}
                  placeholder="Choose a username"
                  required
                  disabled={loading}
                  style={{
                    width: "100%",
                    padding: "12px 16px",
                    borderRadius: "10px",
                    border: "1px solid rgba(60,26,107, 0.5)",
                    backgroundColor: "rgba(0, 0, 0, 0.7)",
                    color: "white",
                    fontSize: "1rem",
                    boxSizing: "border-box",
                    transition: "border-color 0.3s ease"
                  }}
                  onFocus={(e) => e.target.style.borderColor = "#3c1a6b"}
                  onBlur={(e) => e.target.style.borderColor = "rgba(60,26,107, 0.5)"}
                />
              </div>

              <div style={{ marginBottom: "1.5rem" }}>
                <label style={{
                  display: "block",
                  color: "white",
                  marginBottom: "0.5rem",
                  fontWeight: "bold"
                }}>
                  Email
                </label>
                <input
                  type="email"
                  name="email"
                  value={formData.email}
                  onChange={handleInputChange}
                  placeholder="Enter your email"
                  required
                  disabled={loading}
                  style={{
                    width: "100%",
                    padding: "12px 16px",
                    borderRadius: "10px",
                    border: "1px solid rgba(60,26,107, 0.5)",
                    backgroundColor: "rgba(0, 0, 0, 0.7)",
                    color: "white",
                    fontSize: "1rem",
                    boxSizing: "border-box",
                    transition: "border-color 0.3s ease"
                  }}
                  onFocus={(e) => e.target.style.borderColor = "#3c1a6b"}
                  onBlur={(e) => e.target.style.borderColor = "rgba(60,26,107, 0.5)"}
                />
              </div>

              <div style={{ marginBottom: "1.5rem" }}>
                <label style={{
                  display: "block",
                  color: "white",
                  marginBottom: "0.5rem",
                  fontWeight: "bold"
                }}>
                  Password
                </label>
                <input
                  type="password"
                  name="password"
                  value={formData.password}
                  onChange={handleInputChange}
                  placeholder="Create a password"
                  required
                  disabled={loading}
                  style={{
                    width: "100%",
                    padding: "12px 16px",
                    borderRadius: "10px",
                    border: "1px solid rgba(60,26,107, 0.5)",
                    backgroundColor: "rgba(0, 0, 0, 0.7)",
                    color: "white",
                    fontSize: "1rem",
                    boxSizing: "border-box",
                    transition: "border-color 0.3s ease"
                  }}
                  onFocus={(e) => e.target.style.borderColor = "#3c1a6b"}
                  onBlur={(e) => e.target.style.borderColor = "rgba(60,26,107, 0.5)"}
                />
              </div>

              <div style={{ marginBottom: "1.5rem" }}>
                <label style={{
                  display: "block",
                  color: "white",
                  marginBottom: "0.5rem",
                  fontWeight: "bold"
                }}>
                  Confirm Password
                </label>
                <input
                  type="password"
                  name="confirmPassword"
                  value={formData.confirmPassword}
                  onChange={handleInputChange}
                  placeholder="Confirm your password"
                  required
                  disabled={loading}
                  style={{
                    width: "100%",
                    padding: "12px 16px",
                    borderRadius: "10px",
                    border: "1px solid rgba(60,26,107, 0.5)",
                    backgroundColor: "rgba(0, 0, 0, 0.7)",
                    color: "white",
                    fontSize: "1rem",
                    boxSizing: "border-box",
                    transition: "border-color 0.3s ease"
                  }}
                  onFocus={(e) => e.target.style.borderColor = "#3c1a6b"}
                  onBlur={(e) => e.target.style.borderColor = "rgba(60,26,107, 0.5)"}
                />
              </div>
            </>
          )}

          {error && (
            <div style={{
              backgroundColor: "rgba(220, 53, 69, 0.2)",
              color: "#f5c6cb",
              padding: "1rem",
              borderRadius: "8px",
              marginBottom: "1.5rem",
              border: "1px solid rgba(220, 53, 69, 0.3)",
              textAlign: "center"
            }}>
              ⚠️ {error}
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            style={{
              width: "100%",
              padding: "12px",
              backgroundColor: loading ? "#6c757d" : "#3c1a6b",
              color: "white",
              border: "none",
              borderRadius: "10px",
              fontSize: "1.1rem",
              fontWeight: "bold",
              cursor: loading ? "not-allowed" : "pointer",
              transition: "all 0.3s ease",
              boxShadow: "0 4px 15px rgba(60,26,107, 0.4)"
            }}
            onMouseEnter={(e) => {
              if (!loading) {
                e.target.style.backgroundColor = "#2d1554";
                e.target.style.transform = "translateY(-1px)";
              }
            }}
            onMouseLeave={(e) => {
              if (!loading) {
                e.target.style.backgroundColor = "#3c1a6b";
                e.target.style.transform = "translateY(0)";
              }
            }}
          >
            {loading ? "🔄 Please wait..." : isLogin ? "🚀 Sign In" : "✨ Create Account"}
          </button>
        </form>


        {/* Footer */}
        <div style={{
          textAlign: "center",
          marginTop: "2rem",
          color: "#666",
          fontSize: "0.9rem"
        }}>
          <p style={{ margin: 0 }}>
            🤖 Powered by AI • 🔐 Secure Database Storage
          </p>
        </div>
      </div>
    </div>
  );
};

// Navigation Component (Updated with logout)
const Navigation = () => {
  const { currentUser, logout } = useAppContext();

  return (
    <nav style={{
      backgroundColor: "rgba(0, 0, 0, 0.7)",
      padding: "1rem 2rem",
      marginBottom: "2rem",
      boxShadow: "0 2px 4px rgba(0,0,0,0.5), 0 0 20px rgba(60,26,107, 0.2)",
      border: "1px solid rgba(60,26,107, 0.3)"
    }}>
      <div style={{
        maxWidth: "1200px",
        margin: "0 auto",
        display: "flex",
        justifyContent: "space-between",
        alignItems: "center"
      }}>
        <link href="https://fonts.googleapis.com/css2?family=Poppins:ital,wght@0,100;0,200;0,300;0,400;0,500;0,600;0,700;0,800;0,900;1,100;1,200;1,300;1,400;1,500;1,600;1,700;1,800;1,900&family=Ubuntu+Mono:ital,wght@0,400;0,700;1,400;1,700&display=swap" rel="stylesheet" />
        <Link to="/" style={{
          color: "white",
          textDecoration: "none",
          fontSize: "1.5rem",
          fontWeight: "bold",
          fontFamily: 'Poppins',
          textShadow: "0 0 10px rgba(60,26,107, 0.5)"
        }}>
          🎯 SkillPath AI
        </Link>
        
        <div style={{ display: "flex", alignItems: "center", gap: "1rem" }}>
          <Link to="/" style={{
            color: "white",
            textDecoration: "none",
            marginRight: "1rem",
            padding: "0.5rem 1rem",
            borderRadius: "12px",
            transition: "background-color 0.3s",
            fontFamily: 'Poppins',
            fontWeight: "bold",
            backgroundColor: "rgba(60,26,107, 0.3)",
            border: "1px solid rgba(60,26,107, 0.4)"
          }}>
            Home
          </Link>
          <Link to="/roadmaps" style={{
            color: "white",
            textDecoration: "none",
            padding: "0.5rem 1rem",
            borderRadius: "12px",
            fontFamily: 'Poppins',
            backgroundColor: "rgba(60,26,107, 0.3)",
            fontWeight: "bold",
            border: "1px solid rgba(60,26,107, 0.4)",
            marginRight: "1rem"
          }}>
            Roadmaps
          </Link>
          
          
          
          <Link to="/profile" style={{
            color: "white",
            textDecoration: "none",
            padding: "0.5rem 1rem",
            borderRadius: "12px",
            transition: "background-color 0.3s",
            fontFamily: 'Poppins',
            backgroundColor: "rgba(60,26,107, 0.3)",
            fontWeight: "bold",
            border: "1px solid rgba(60,26,107, 0.4)",
            marginRight: "1rem"
          }}>
            👤 Profile
          </Link>
          
          <Link to="/settings" style={{
            color: "white",
            textDecoration: "none",
            padding: "0.5rem 1rem",
            borderRadius: "12px",
            transition: "background-color 0.3s",
            fontFamily: 'Poppins',
            backgroundColor: "rgba(60,26,107, 0.3)",
            fontWeight: "bold",
            border: "1px solid rgba(60,26,107, 0.4)",
            marginRight: "1rem"
          }}>
            ⚙️ Settings
          </Link>
          
          {/* User Info and Logout */}
          <div style={{
            display: "flex",
            alignItems: "center",
            gap: "1rem",
            padding: "0.5rem 1rem",
            backgroundColor: "rgba(60,26,107, 0.2)",
            borderRadius: "12px",
            border: "1px solid rgba(60,26,107, 0.3)"
          }}>
            <span style={{
              color: "white",
              fontFamily: 'Poppins',
              fontSize: "0.9rem"
            }}>
              👋 Hi, {currentUser?.name}!
            </span>
            <button
              onClick={logout}
              style={{
                background: "none",
                border: "none",
                color: "#ff6b6b",
                cursor: "pointer",
                fontSize: "0.9rem",
                fontFamily: 'Poppins',
                fontWeight: "bold"
              }}
            >
              🚪 Logout
            </button>
          </div>
        </div>
      </div>
    </nav>
  );
};

// Enhanced Landing Page
function Home() {
  const navigate = useNavigate();
  const { currentUser } = useAppContext();

  return (
    <div style={{
      minHeight: "80vh",
      display: "flex",
      flexDirection: "column",
      alignItems: "center",
      justifyContent: "center",
      fontFamily: "Arial, sans-serif",
      padding: "2rem",
      color: "white",
      textAlign: "center"
    }}>
      <div style={{
        maxWidth: "800px",
        padding: "3rem",
        backgroundColor: "rgba(0, 0, 0, 0.7)",
        borderRadius: "15px",
        backdropFilter: "blur(10px)",
        boxShadow: "0 8px 32px rgba(0, 0, 0, 0.5), 0 0 50px rgba(60,26,107, 0.2)"
      }}>
        <h1 style={{ 
          fontSize: "3rem", 
          marginBottom: "1rem",
          textShadow: "2px 2px 4px rgba(0,0,0,0.5), 0 0 20px rgba(60,26,107, 0.5)"
        }}>
          🎯 Welcome to SkillPath AI, {currentUser?.name}!
        </h1>
        <p style={{ 
          fontSize: "1.3rem", 
          marginBottom: "2rem", 
          opacity: 0.9,
          lineHeight: "1.6"
        }}>
          Transform your skills into your dream career with personalized, 
          AI-generated learning roadmaps tailored just for you.
        </p>
        
        <div style={{
          display: "flex",
          gap: "1rem",
          justifyContent: "center",
          flexWrap: "wrap",
          marginBottom: "2rem"
        }}>
          <div style={{ textAlign: "center", minWidth: "150px" }}>
            <div style={{ fontSize: "2rem", marginBottom: "0.5rem" }}>🤖</div>
            <p>AI-Powered</p>
          </div>
          <div style={{ textAlign: "center", minWidth: "150px" }}>
            <div style={{ fontSize: "2rem", marginBottom: "0.5rem" }}>🎯</div>
            <p>Personalized</p>
          </div>
          <div style={{ textAlign: "center", minWidth: "150px" }}>
            <div style={{ fontSize: "2rem", marginBottom: "0.5rem" }}>⚡</div>
            <p>Fast & Free</p>
          </div>
        </div>

        <button
          onClick={() => navigate('/roadmaps')}
          style={{
            padding: "1rem 2rem",
            backgroundColor: "#3c1a6b",
            color: "white",
            border: "none",
            borderRadius: "50px",
            fontSize: "1.2rem",
            cursor: "pointer",
            transition: "all 0.3s ease",
            boxShadow: "0 4px 15px rgba(60,26,107, 0.3), 0 0 30px rgba(60,26,107, 0.2)",
            transform: "translateY(0)"
          }}
          onMouseEnter={(e) => {
            e.target.style.transform = "translateY(-2px)";
            e.target.style.boxShadow = "0 6px 20px rgba(60,26,107, 0.5), 0 0 40px rgba(60,26,107, 0.3)";
          }}
          onMouseLeave={(e) => {
            e.target.style.transform = "translateY(0)";
            e.target.style.boxShadow = "0 4px 15px rgba(60,26,107, 0.3), 0 0 30px rgba(60,26,107, 0.2)";
          }}
        >
          🚀 Start Your Journey
        </button>
      </div>
    </div>
  );
}

// 404 Page
function NotFound() {
  return (
    <div style={{
      textAlign: "center",
      padding: "4rem 2rem",
      fontFamily: "Arial, sans-serif"
    }}>
      <h1 style={{ fontSize: "4rem", margin: 0, color: "#6c757d" }}>404</h1>
      <p style={{ fontSize: "1.2rem", color: "#6c757d", marginBottom: "2rem" }}>
        Page not found
      </p>
      <Link to="/" style={{
        color: "#3c1a6b",
        textDecoration: "none",
        fontSize: "1.1rem",
        padding: "0.5rem 1rem",
        border: "2px solid #3c1a6b",
        borderRadius: "6px",
        transition: "all 0.3s ease"
      }}>
        🏠 Go Home
      </Link>
    </div>
  );
}

// Protected Route Component
const ProtectedRoute = ({ children }) => {
  const { isAuthenticated } = useAppContext();
  
  if (!isAuthenticated) {
    return <SignIn />;
  }
  
  return children;
};

// Main App Component
function App() {
  return (
    <ErrorBoundary>
      <AppContextProvider>
        <Router>
          <div style={{ 
            minHeight: "100vh", 
            backgroundImage: "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='500' height='500' viewBox='0 0 500 500'%3E%3Ccircle cx='100' cy='100' r='0.8' fill='%23fff' opacity='0.6' /%3E%3Ccircle cx='400' cy='150' r='0.8' fill='%23fff' opacity='0.9' /%3E%3Ccircle cx='250' cy='400' r='0.8' fill='%23fff' opacity='0.9' /%3E%3C/svg%3E\"), radial-gradient(ellipse at center, #0a0a1a 0%, #0f0a1f 50%, #000000 100%)",
            backgroundRepeat: "repeat, no-repeat",
            backgroundSize: "500px 500px, cover"
          }}>
            <Routes>
              <Route path="/*" element={
                <ProtectedRoute>
                  <>
                    <Navigation />
                    <main>
                      <Routes>
                        <Route path="/" element={<Home />} />
                                                                                                <Route path="/roadmaps" element={<RoadmapsPage />} />
                        <Route path="/roadmaps/:id" element={<RoadmapsPage />} />
                        <Route path="/profile" element={<Profile />} />
                        <Route path="/settings" element={<Settings />} />
                        <Route path="*" element={<NotFound />} />
                      </Routes>
                    </main>
                    
                    <footer style={{
                      textAlign: "center",
                      padding: "2rem",
                      color: "#a0a0a0",
                      borderTop: "1px solid rgba(60,26,107, 0.3)",
                      marginTop: "4rem",
                      backgroundColor: "rgba(0, 0, 0, 0.7)"
                    }}>
                      <p style={{ margin: 0 }}>
                        Using React & Gemini AI
                      </p>
                    </footer>
                  </>
                </ProtectedRoute>
              } />
            </Routes>
          </div>
        </Router>
      </AppContextProvider>
    </ErrorBoundary>
  );
}

export default App;