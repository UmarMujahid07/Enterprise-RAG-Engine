
"use client";

import { useEffect, useState, useRef } from "react";
import { useRouter } from "next/navigation";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
    Paperclip,
    FileText,
    Sparkles,
    Search,
    LayoutDashboard,
    FileStack,
    Files
} from "lucide-react";
// ============================================================
// TYPES
// ============================================================

type Source = {
    source: string;
    page: number;
    snippet: string;
};

type ChatMessage = {
    id: number;
    role: "user" | "assistant";
    content: string;
    sources?: Source[] | null;
};

type Conversation = {
    id: number;
    title: string;
    retrieval_mode: "all_documents" | "document_specific";
    document_ids: string[];
    created_at: string;
    updated_at: string;
};

interface DocumentItem {
    id: string;
    filename: string;
    chunks_count: number;
    pages: number[];
}

// ============================================================
// DASHBOARD
// ============================================================

export default function Home() {
    const router = useRouter();

    // ---------- State ----------

    const [question, setQuestion] = useState("");
    const [messages, setMessages] = useState<ChatMessage[]>([]);
    const [activeSection, setActiveSection] = useState("overview");

    const [conversations, setConversations] = useState<Conversation[]>([]);
    const [conversationId, setConversationId] = useState<number | null>(null);
    const [retrievalMode, setRetrievalMode] = useState<
        "all_documents" | "document_specific"
    >("all_documents");

    const [selectedDocumentIds, setSelectedDocumentIds] = useState<string[]>([]);
    const [documentModalOpen, setDocumentModalOpen] = useState(false);

    const toggleDocumentSelection = (documentId: string) => {
        setSelectedDocumentIds((previous) =>
            previous.includes(documentId)
                ? previous.filter((id) => id !== documentId)
                : [...previous, documentId]
        );
    };
    const [chatFile, setChatFile] = useState<File | null>(null);
    const chatFileInputRef = useRef<HTMLInputElement>(null);

    const [asking, setAsking] = useState(false);
    const [loadingHistory, setLoadingHistory] = useState(false);

    const [queryError, setQueryError] = useState("");
    const [userEmail, setUserEmail] = useState("");

    const [profileOpen, setProfileOpen] = useState(false);
    useEffect(() => {
        const handleOutsideClick = (event: MouseEvent) => {
            const target = event.target as HTMLElement;

            if (!target.closest(".profile-menu")) {
                setProfileOpen(false);
            }
        };

        document.addEventListener("click", handleOutsideClick);

        return () => {
            document.removeEventListener("click", handleOutsideClick);
        };
    }, []);

    const [documentCount, setDocumentCount] = useState<number | null>(null);

    const [documents, setDocuments] = useState<DocumentItem[]>([]);
    const [loadingDocuments, setLoadingDocuments] = useState(true);

    const [selectedFile, setSelectedFile] = useState<File | null>(null);
    const [uploading, setUploading] = useState(false);
    const [uploadMessage, setUploadMessage] = useState("");
    const [uploadError, setUploadError] = useState("");

    const [authChecking, setAuthChecking] = useState(true);

    const API_URL = "http://127.0.0.1:8000";
    const loadDocuments = async (token: string) => {
        setLoadingDocuments(true);

        try {
            const response = await fetch(`${API_URL}/documents`, {
                headers: {
                    Authorization: `Bearer ${token}`,
                },
            });

            if (!response.ok) {
                throw new Error("Failed to load documents.");
            }

            const data = await response.json();

            setDocuments(data.documents || []);
            setDocumentCount(data.total ?? 0);

        } catch (error) {
            console.error("Document loading error:", error);
        } finally {
            setLoadingDocuments(false);
        }
    };

    const handleDeleteDocument = async (documentId: string) => {
        const confirmed = window.confirm(
            "Are you sure you want to delete this document? This action cannot be undone."
        );

        if (!confirmed) return;

        const token = localStorage.getItem("rag_access_token");

        if (!token) {
            router.replace("/login");
            return;
        }

        try {
            const response = await fetch(
                `${API_URL}/documents/${encodeURIComponent(documentId)}`,
                {
                    method: "DELETE",
                    headers: {
                        Authorization: `Bearer ${token}`,
                    },
                }
            );

            const result = await response.json().catch(() => ({}));

            if (!response.ok) {
                alert(result.detail || "Failed to delete document.");
                return;
            }

            // Remove deleted document from current selection
            setSelectedDocumentIds((previous) =>
                previous.filter((id) => id !== documentId)
            );

            // Refresh document list
            await loadDocuments(token);

            alert("Document deleted successfully!");

        } catch {
            alert("Could not connect to the backend.");
        }
    };

    // ---------- Authentication ----------

    const handleLogout = () => {
        localStorage.removeItem("rag_access_token");
        localStorage.removeItem("rag_user_email");
        window.location.replace("/login");
    };

    // ---------- Load Conversations ----------

    const loadConversations = async () => {
        const token = localStorage.getItem("rag_access_token");

        if (!token) return;

        try {
            const response = await fetch(
                `${API_URL}/conversations`,
                {
                    headers: {
                        Authorization: `Bearer ${token}`,
                    },
                }
            );

            if (!response.ok) return;

            const data: Conversation[] = await response.json();
            setConversations(data);
        } catch (error) {
            console.error("Failed to load conversations:", error);
        }
    };

    // ---------- Start New Chat ----------


    const startNewChat = () => {
        if (asking || loadingHistory) return;

        setConversationId(null);
        setMessages([]);
        setQuestion("");
        setQueryError("");

        // Reset new chat to all-documents mode
        setRetrievalMode("all_documents");
        setSelectedDocumentIds([]);

        setActiveSection("assistant");

        requestAnimationFrame(() => {
            document.getElementById("assistant")?.scrollIntoView({
                behavior: "smooth",
                block: "start",
            });
        });
    };


    // ---------- Open Existing Conversation ----------

    const openConversation = async (id: number) => {
        const token = localStorage.getItem("rag_access_token");

        if (!token) {
            router.replace("/login");
            return;
        }

        if (asking || loadingHistory) return;

        setLoadingHistory(true);
        setQueryError("");

        try {
            // Fetch conversation and current documents
            const [conversationResponse, documentsResponse] = await Promise.all([
                fetch(`${API_URL}/conversations/${id}`, {
                    headers: {
                        Authorization: `Bearer ${token}`,
                    },
                }),
                fetch(`${API_URL}/documents`, {
                    headers: {
                        Authorization: `Bearer ${token}`,
                    },
                }),
            ]);

            const data = await conversationResponse.json();
            const documentsData = await documentsResponse.json();

            if (!conversationResponse.ok) {
                setQueryError(data.detail || "Could not load conversation.");
                return;
            }

            if (!documentsResponse.ok) {
                setQueryError(
                    documentsData.detail || "Could not load documents."
                );
                return;
            }


            const currentDocuments: DocumentItem[] = Array.isArray(documentsData)
                ? documentsData
                : Array.isArray(documentsData.documents)
                    ? documentsData.documents
                    : [];

            setDocuments(currentDocuments);
            setDocumentCount(currentDocuments.length);

            const availableIds = new Set(
                currentDocuments.map((document) => document.id)
            );

            const savedIds: string[] = Array.isArray(data.document_ids)
                ? data.document_ids
                : [];

            const validSelectedIds = savedIds.filter((documentId) =>
                availableIds.has(documentId)
            );

            const restoredMode =
                data.retrieval_mode === "document_specific"
                    ? "document_specific"
                    : "all_documents";

            setConversationId(data.id);
            setMessages(data.messages || []);
            setQuestion("");
            setRetrievalMode(restoredMode);

            setSelectedDocumentIds(
                restoredMode === "document_specific"
                    ? validSelectedIds
                    : []
            );

        } catch {
            setQueryError("Could not connect to the backend.");
        } finally {
            setLoadingHistory(false);
        }
    };

    // ---------- Rename Conversation ----------

    const handleRenameConversation = async (
        id: number,
        currentTitle: string
    ) => {
        const newTitle = window.prompt(
            "Enter new conversation title:",
            currentTitle
        );

        if (newTitle === null) return;

        if (!newTitle.trim()) {
            alert("Conversation title cannot be empty.");
            return;
        }

        const token = localStorage.getItem("rag_access_token");

        if (!token) {
            router.replace("/login");
            return;
        }

        try {
            const response = await fetch(
                `${API_URL}/conversations/${id}`,
                {
                    method: "PATCH",
                    headers: {
                        Authorization: `Bearer ${token}`,
                        "Content-Type": "application/json",
                    },
                    body: JSON.stringify({
                        title: newTitle.trim(),
                    }),
                }
            );

            const result = await response.json().catch(() => ({}));

            if (!response.ok) {
                throw new Error(
                    result.detail || "Failed to rename conversation."
                );
            }

            await loadConversations();
        } catch (error) {
            alert(
                error instanceof Error
                    ? error.message
                    : "Something went wrong."
            );
        }
    };

    // ---------- Delete Conversation ----------

    const handleDeleteConversation = async (id: number) => {
        const confirmed = window.confirm(
            "Are you sure you want to delete this conversation?"
        );

        if (!confirmed) return;

        const token = localStorage.getItem("rag_access_token");

        if (!token) {
            router.replace("/login");
            return;
        }

        try {
            const response = await fetch(
                `${API_URL}/conversations/${id}`,
                {
                    method: "DELETE",
                    headers: {
                        Authorization: `Bearer ${token}`,
                    },
                }
            );

            if (!response.ok) {
                const result = await response.json().catch(() => ({}));

                throw new Error(
                    result.detail || "Failed to delete conversation."
                );
            }

            if (conversationId === id) {
                setConversationId(null);
                setMessages([]);
                setQuestion("");
                setQueryError("");
            }

            await loadConversations();
        } catch (error) {
            alert(
                error instanceof Error
                    ? error.message
                    : "Something went wrong."
            );
        }
    };

    // ---------- PDF Upload ----------

    const handleUpload = async () => {
        if (!selectedFile) {
            setUploadError("Please select a PDF file first.");
            return;
        }

        if (selectedFile.size > 10 * 1024 * 1024) {
            setUploadError("The PDF must be smaller than 10 MB.");
            return;
        }

        const token = localStorage.getItem("rag_access_token");

        if (!token) {
            router.replace("/login");
            return;
        }

        setUploading(true);
        setUploadMessage("");
        setUploadError("");

        const formData = new FormData();
        formData.append("file", selectedFile);

        try {
            const response = await fetch(
                `${API_URL}/upload-pdf`,
                {
                    method: "POST",
                    headers: {
                        Authorization: `Bearer ${token}`,
                    },
                    body: formData,
                }
            );

            const result = await response.json().catch(() => ({}));

            if (!response.ok) {
                setUploadError(result.detail || "PDF upload failed.");
                return;
            }

            setUploadMessage(
                result.message || "PDF uploaded successfully!"
            );

            await loadDocuments(token);

            setSelectedFile(null);
        } catch {
            setUploadError(
                "Could not connect to the backend. Please try again."
            );
        } finally {
            setUploading(false);
        }
    };

    // ---------- Ask Question ----------




    const handleAskQuestion = async () => {
        const currentQuestion = question.trim();
        const currentFile = chatFile;

        if ((!currentQuestion && !currentFile) || asking) return;

        const token = localStorage.getItem("rag_access_token");

        if (!token) {
            router.replace("/login");
            return;
        }

        if (currentFile) {
            const isPdf =
                currentFile.type === "application/pdf" ||
                currentFile.name.toLowerCase().endsWith(".pdf");

            if (!isPdf) {
                setQueryError("Please select a valid PDF file.");
                return;
            }

            if (currentFile.size > 10 * 1024 * 1024) {
                setQueryError("The PDF must be smaller than 10 MB.");
                return;
            }
        }

        if (
            retrievalMode === "document_specific" &&
            selectedDocumentIds.length === 0 &&
            !currentFile
        ) {
            setQueryError("Please select at least one document.");
            return;
        }

        const previousMessages = messages;

        setAsking(true);
        setQueryError("");
        setQuestion("");

        if (currentQuestion) {
            const temporaryUserMessage: ChatMessage = {
                id: Date.now(),
                role: "user",
                content: currentQuestion,
            };

            setMessages((previous) => [...previous, temporaryUserMessage]);
        }

        try {
            let uploadedDocumentId: string | null = null;

            // STEP 1: Upload PDF if attached
            if (currentFile) {
                setUploading(true);

                const formData = new FormData();
                formData.append("file", currentFile);

                const uploadResponse = await fetch(
                    `${API_URL}/upload-pdf`,
                    {
                        method: "POST",
                        headers: {
                            Authorization: `Bearer ${token}`,
                        },
                        body: formData,
                    }
                );

                const uploadResult = await uploadResponse
                    .json()
                    .catch(() => ({}));

                if (!uploadResponse.ok) {
                    setMessages(previousMessages);
                    setQuestion(currentQuestion);
                    setQueryError(uploadResult.detail || "PDF upload failed.");
                    return;
                }

                if (!uploadResult.document_id) {
                    throw new Error(
                        "Upload succeeded but document ID was not returned."
                    );
                }

                uploadedDocumentId = uploadResult.document_id;

                await loadDocuments(token);

                setChatFile(null);

                if (chatFileInputRef.current) {
                    chatFileInputRef.current.value = "";
                }

                // STEP 2: PDF only - create conversation
                if (!currentQuestion) {
                    const newSelectedIds: string[] =
                        retrievalMode === "document_specific" && uploadedDocumentId
                            ? [...new Set([
                                ...selectedDocumentIds,
                                uploadedDocumentId,
                            ])]
                            : retrievalMode === "document_specific"
                                ? [...selectedDocumentIds]
                                : [];

                    const conversationResponse = await fetch(
                        `${API_URL}/conversations`,
                        {
                            method: "POST",
                            headers: {
                                Authorization: `Bearer ${token}`,
                                "Content-Type": "application/json",
                            },
                            body: JSON.stringify({
                                title: currentFile.name,
                                initial_message: `PDF "${currentFile.name}" has been uploaded and indexed successfully. You can now ask questions about this document.`,
                                retrieval_mode: retrievalMode,
                                document_ids: newSelectedIds,
                            }),
                        }
                    );

                    const conversationResult =
                        await conversationResponse.json();

                    if (!conversationResponse.ok) {
                        throw new Error(
                            conversationResult.detail ||
                            "Could not create conversation."
                        );
                    }

                    setConversationId(conversationResult.id);
                    setSelectedDocumentIds(newSelectedIds);

                    const confirmationMessage: ChatMessage = {
                        id: Date.now() + 1,
                        role: "assistant",
                        content: `**${currentFile.name}** has been uploaded and indexed successfully. You can now ask questions about this document.`,
                    };

                    setMessages([confirmationMessage]);

                    await loadConversations();

                    setUploadMessage(
                        "PDF uploaded successfully! Your chat is ready."
                    );

                    return;
                }
            }

            setUploading(false);

            // STEP 3: Prepare latest retrieval scope
            const effectiveDocumentIds =
                retrievalMode === "document_specific"
                    ? [...new Set([
                        ...selectedDocumentIds,
                        ...(uploadedDocumentId ? [uploadedDocumentId] : []),
                    ])]
                    : [];

            if (
                retrievalMode === "document_specific" &&
                effectiveDocumentIds.length === 0
            ) {
                setMessages(previousMessages);
                setQuestion(currentQuestion);
                setQueryError("Please select at least one document.");
                return;
            }

            // STEP 4: Ask question
            const response = await fetch(`${API_URL}/query`, {
                method: "POST",
                headers: {
                    Authorization: `Bearer ${token}`,
                    "Content-Type": "application/json",
                },
                body: JSON.stringify({
                    question: currentQuestion,
                    conversation_id: conversationId,
                    retrieval_mode: retrievalMode,
                    document_ids: effectiveDocumentIds,
                }),
            });

            const result = await response.json();

            if (!response.ok) {
                setMessages(previousMessages);
                setQuestion(currentQuestion);
                setQueryError(
                    result.detail ||
                    "Something went wrong while processing your question."
                );
                return;
            }

            if (!result.conversation_id) {
                throw new Error("Backend did not return conversation_id.");
            }

            if (retrievalMode === "document_specific") {
                setSelectedDocumentIds(effectiveDocumentIds);
            }

            // STEP 5: Display AI response
            const assistantMessage: ChatMessage = {
                id: Date.now() + 1,
                role: "assistant",
                content: result.answer || "",
                sources: result.sources || [],
            };

            setConversationId(result.conversation_id);

            setMessages((previous) => [
                ...previous,
                assistantMessage,
            ]);

            await loadConversations();

        } catch (error) {
            console.error("Request failed:", error);

            setMessages(previousMessages);
            setQuestion(currentQuestion);

            setQueryError(
                error instanceof Error
                    ? error.message
                    : "Could not complete your request. Please check your backend connection."
            );

        } finally {
            setUploading(false);
            setAsking(false);
        }
    };




    // ---------- Verify Session ----------

    useEffect(() => {
        async function verifySession() {
            const token = localStorage.getItem("rag_access_token");

            if (!token) {
                router.replace("/login");
                return;
            }

            setUserEmail(
                localStorage.getItem("rag_user_email") || ""
            );

            try {
                const response = await fetch(
                    `${API_URL}/me`,
                    {
                        headers: {
                            Authorization: `Bearer ${token}`,
                        },
                    }
                );

                if (!response.ok) {
                    localStorage.removeItem("rag_access_token");
                    localStorage.removeItem("rag_user_email");
                    router.replace("/login");
                    return;
                }

                await loadDocuments(token);

                await loadConversations();

                setAuthChecking(false);

            } catch {
                localStorage.removeItem("rag_access_token");
                localStorage.removeItem("rag_user_email");
                router.replace("/login");
            }
        }

        verifySession();
    }, [router]);

    // ---------- Loading Screen ----------

    if (authChecking) {
        return (
            <div className="auth-loading">
            </div>
        );
    }

    // ============================================================
    // UI
    // ============================================================

    return (
        <main className="dashboard">

            {/* SIDEBAR */}

            <aside className="sidebar">

                <div className="brand">
                    <img src="/nexora-logo.png" alt="NEXORA" className="brand-logo" />
                    <div>
                        <h2>NEXORA</h2>
                        <span>Enterprise AI</span>
                    </div>
                </div>

                <p className="nav-label">WORKSPACE</p>

                <nav className="navigation">
                    <a
                        className={`nav-item ${activeSection === "overview" ? "active" : ""}`}
                        href="#overview"
                        onClick={() => setActiveSection("overview")}
                    >
                        <LayoutDashboard size={19} strokeWidth={1.8} />
                        <span>Overview</span>
                    </a>

                    <a
                        className={`nav-item ${activeSection === "assistant" ? "active" : ""}`}
                        href="#assistant"
                        onClick={() => setActiveSection("assistant")}
                    >
                        <Sparkles size={19} strokeWidth={1.8} />
                        <span>AI Assistant</span>
                    </a>

                    <a
                        className={`nav-item ${activeSection === "documents" ? "active" : ""}`}
                        href="#documents"
                        onClick={() => setActiveSection("documents")}
                    >
                        <Files size={19} strokeWidth={1.8} />
                        <span>Documents</span>
                    </a>
                </nav>

                {/* NEW CHAT */}


                <button
                    type="button"
                    className="new-chat-button"
                    onClick={startNewChat}
                    disabled={asking || loadingHistory}
                >
                    + New Chat
                </button>


                {/* CONVERSATION HISTORY */}

                <p className="nav-label">CONVERSATIONS</p>

                <div className="conversation-list">

                    {conversations.map((conversation) => (
                        <div
                            key={conversation.id}
                            className={`conversation-item ${conversationId === conversation.id
                                ? "active"
                                : ""
                                }`}
                        >
                            <button
                                type="button"
                                className="conversation-title"
                                onClick={() =>
                                    openConversation(conversation.id)
                                }
                                disabled={asking || loadingHistory}
                                title={conversation.title}
                            >
                                {conversation.title}
                            </button>

                            <div className="conversation-actions">

                                <button
                                    type="button"
                                    onClick={() =>
                                        handleRenameConversation(
                                            conversation.id,
                                            conversation.title
                                        )
                                    }
                                    disabled={asking || loadingHistory}
                                    title="Rename conversation"
                                >
                                    Rename
                                </button>

                                <button
                                    type="button"
                                    onClick={() =>
                                        handleDeleteConversation(
                                            conversation.id
                                        )
                                    }
                                    disabled={asking || loadingHistory}
                                    title="Delete conversation"
                                >
                                    Delete
                                </button>

                            </div>
                        </div>
                    ))}

                    {conversations.length === 0 && (
                        <p className="file-note">
                            No previous conversations.
                        </p>
                    )}

                </div>
            </aside>

            {/* MAIN CONTENT */}

            <section className="main-content" id="overview">

                {/* HEADER */}

                <header className="topbar">

                    <div>
                        <p className="eyebrow">
                            WORKSPACE / OVERVIEW
                        </p>
                        <h1>Knowledge Dashboard</h1>
                    </div>

                    <div className="topbar-actions">
                        <div className="profile-menu">
                            <button
                                type="button"
                                className="profile-trigger"
                                aria-label="Toggle profile menu"
                                aria-expanded={profileOpen}
                                onClick={() => setProfileOpen((prev) => !prev)}
                            >
                                <div className="user-avatar">
                                    {(userEmail || "U").charAt(0).toUpperCase()}
                                </div>
                            </button>

                            {profileOpen && (
                                <div className="profile-dropdown">
                                    <div className="profile-dropdown-header">
                                        <div className="profile-dropdown-avatar">
                                            {(userEmail || "U").charAt(0).toUpperCase()}
                                        </div>

                                        <div className="profile-dropdown-info">
                                            <strong>My Account</strong>
                                            <span>{userEmail}</span>
                                        </div>
                                    </div>

                                    <div className="profile-dropdown-divider" />

                                    <button
                                        className="logout-button"
                                        onClick={handleLogout}
                                    >
                                        <span>Log out</span>
                                    </button>
                                </div>
                            )}
                        </div>
                    </div>

                </header>

                {/* WELCOME */}

                <section className="welcome">

                    <div>
                        <p className="eyebrow light">
                            YOUR KNOWLEDGE, CONNECTED
                        </p>

                        <h2>
                            Ask your documents
                            <br />
                            anything.
                        </h2>

                        <p>
                            Search your knowledge base and get answers
                            grounded in your documents, with source references.
                        </p>

                        <a
                            className="primary-button"
                            href="#assistant"
                        >
                            Ask a question <span>→</span>
                        </a>
                    </div>

                    <div className="welcome-art" aria-hidden="true">
                        <div className="orbit orbit-one" />
                        <div className="orbit orbit-two" />

                        <div className="document-illustration">
                            <div className="doc-fold" />
                            <span>AI</span>
                            <i />
                            <i />
                            <i />
                        </div>

                        <div className="floating-chip">
                            ✳ Semantic search
                        </div>
                    </div>

                </section>

                {/* STATISTICS */}

                <section
                    className="stats-grid"
                    aria-label="Workspace statistics"
                >

                    <article className="stat-card">
                        <span className="stat-icon purple">
                            <FileText size={21} strokeWidth={1.8} />
                        </span>
                        <p>Documents indexed</p>
                        <h3>
                            {documentCount === null
                                ? "Loading..."
                                : documentCount}
                        </h3>
                        <small>Your uploaded documents</small>
                    </article>

                    <article className="stat-card">
                        <span className="stat-icon green">
                            <Sparkles size={21} strokeWidth={1.8} />
                        </span>
                        <p>AI answers</p>
                        <h3>Ready</h3>
                        <small>Grounded in your documents</small>
                    </article>

                    <article className="stat-card">
                        <span className="stat-icon orange">
                            <Search size={21} strokeWidth={1.8} />
                        </span>
                        <p>Knowledge retrieval</p>
                        <h3>Active</h3>
                        <small>Backend connected</small>
                    </article>

                </section>

                {/* CONTENT */}

                <div className="content-grid">

                    {/* DOCUMENT UPLOAD */}

                    <section
                        className="panel upload-panel"
                        id="documents"
                    >

                        <div className="panel-heading">
                            <div>
                                <p className="eyebrow">
                                    KNOWLEDGE BASE
                                </p>
                                <h2>Documents</h2>
                            </div>

                            <span className="subtle-tag">PDF</span>
                        </div>

                        <div className="upload-zone">

                            <div className="upload-icon">↑</div>

                            <h3>Upload your documents</h3>

                            <p>
                                Select a PDF document to add it to your
                                knowledge base.
                            </p>

                            <label className="upload-button">
                                {selectedFile
                                    ? "Change PDF"
                                    : "Choose PDF"}

                                <input
                                    type="file"
                                    accept=".pdf,application/pdf"
                                    hidden
                                    onChange={(event) => {
                                        const file =
                                            event.target.files?.[0] || null;

                                        setSelectedFile(file);
                                        setUploadMessage("");
                                        setUploadError("");
                                    }}
                                />
                            </label>

                            {selectedFile && (
                                <p className="file-note">
                                    Selected: {selectedFile.name}
                                </p>
                            )}

                            {selectedFile && (
                                <button
                                    type="button"
                                    className="upload-button"
                                    onClick={handleUpload}
                                    disabled={uploading}
                                >
                                    {uploading
                                        ? "Uploading..."
                                        : "Upload PDF"}
                                </button>
                            )}

                            {uploadMessage && (
                                <div className="upload-success">
                                    <span className="upload-success-icon">
                                        ✓
                                    </span>

                                    <div>
                                        <strong>Upload complete</strong>
                                        <p>{uploadMessage}</p>
                                    </div>
                                </div>
                            )}

                            {uploadError && (
                                <div
                                    className="upload-error"
                                    role="alert"
                                >
                                    <span className="upload-error-icon">
                                        !
                                    </span>

                                    <div>
                                        <strong>Upload failed</strong>
                                        <p>{uploadError}</p>
                                    </div>
                                </div>
                            )}

                            {!selectedFile && (
                                <span className="file-note">
                                    PDF files only · Maximum 10 MB
                                </span>
                            )}

                        </div>

                        <div className="documents-list">

                            {loadingDocuments ? (
                                <p className="document-status">
                                    Loading documents...
                                </p>
                            ) : documents.length === 0 ? (
                                <div className="empty-documents">
                                    <span className="empty-documents-icon">
                                        <FileText size={30} strokeWidth={1.7} />
                                    </span>
                                    <div>
                                        <strong>No documents uploaded yet</strong>
                                        <p>Upload a PDF to get started.</p>
                                    </div>
                                </div>
                            ) : (
                                documents.map((document) => (
                                    <div
                                        className="document-item"
                                        key={document.id}
                                    >
                                        <span className="document-file-icon">
                                            <FileText size={22} strokeWidth={1.8} />
                                        </span>

                                        <div className="document-info">
                                            <strong>{document.filename}</strong>

                                            <p>
                                                {document.pages.length} pages ·{" "}
                                                {document.chunks_count} indexed chunks
                                            </p>
                                        </div>


                                        <button
                                            type="button"
                                            className="document-delete-button"
                                            onClick={() => handleDeleteDocument(document.id)}
                                        >
                                            Delete
                                        </button>
                                    </div>
                                ))
                            )}

                        </div>

                    </section>

                    {/* AI ASSISTANT */}

                    <section
                        className="panel assistant-panel"
                        id="assistant"
                    >

                        <div className="panel-heading">

                            <div>
                                <p className="eyebrow">
                                    RETRIEVAL AUGMENTED GENERATION
                                </p>
                                <h2>AI Assistant</h2>
                            </div>

                        </div>



                        {/* DOCUMENT RETRIEVAL SCOPE */}
                        <div className="retrieval-scope">
                            <div className="retrieval-header">
                                <div>
                                    <h3>Knowledge sources</h3>
                                    <p>Choose which documents the AI should search.</p>
                                </div>
                                <span className="retrieval-count">
                                    {retrievalMode === "all_documents"
                                        ? `${documents.length} documents`
                                        : `${selectedDocumentIds.length} selected`}
                                </span>
                            </div>

                            <div className="retrieval-modes">
                                <button
                                    type="button"
                                    className={`retrieval-mode-card ${retrievalMode === "all_documents" ? "active" : ""
                                        }`}
                                    onClick={() => {
                                        setRetrievalMode("all_documents");
                                    }}
                                    disabled={asking || loadingHistory}
                                >
                                    <span className="mode-icon">
                                        <Files size={21} strokeWidth={1.8} />
                                    </span>
                                    <span className="mode-details">
                                        <strong>All documents</strong>
                                        <small>Search across your entire library</small>
                                    </span>
                                    <span className="mode-radio">
                                        {retrievalMode === "all_documents" ? "✓" : ""}
                                    </span>
                                </button>

                                <button
                                    type="button"
                                    className={`retrieval-mode-card ${retrievalMode === "document_specific" ? "active" : ""
                                        }`}
                                    onClick={() => {
                                        setRetrievalMode("document_specific");
                                        setDocumentModalOpen(true);
                                    }}
                                    disabled={asking || loadingHistory}
                                >
                                    <span className="mode-icon">
                                        <FileStack size={21} strokeWidth={1.8} />
                                    </span>
                                    <span className="mode-details">
                                        <strong>Specific documents</strong>
                                        <small>
                                            {selectedDocumentIds.length > 0
                                                ? `${selectedDocumentIds.length} documents selected`
                                                : "Click to choose documents"}
                                        </small>
                                    </span>
                                    <span className="mode-radio">
                                        {retrievalMode === "document_specific" ? "✓" : ""}
                                    </span>
                                </button>
                            </div>

                            

                            {documentModalOpen && retrievalMode === "document_specific" && (
                                <div
                                    className="document-modal-overlay"
                                    onClick={() => setDocumentModalOpen(false)}
                                >
                                    <div
                                        className="document-modal"
                                        role="dialog"
                                        aria-modal="true"
                                        aria-labelledby="document-modal-title"
                                        onClick={(event) => event.stopPropagation()}
                                    >
                                        <div className="document-modal-header">
                                            <div>
                                                <h3 id="document-modal-title">Select Documents</h3>
                                                <p>Choose which documents NEXORA should search.</p>
                                            </div>

                                            <button
                                                type="button"
                                                className="document-modal-close"
                                                onClick={() => setDocumentModalOpen(false)}
                                                aria-label="Close"
                                            >
                                                ×
                                            </button>
                                        </div>

                                        <div className="document-modal-count">
                                            {selectedDocumentIds.length} of {documents.length} selected
                                        </div>

                                        {documents.length > 0 ? (
                                            <div className="document-modal-list">
                                                {documents.map((document) => (
                                                    <label
                                                        className={`document-picker-item ${selectedDocumentIds.includes(document.id)
                                                            ? "selected"
                                                            : ""
                                                            }`}
                                                        key={document.id}
                                                    >
                                                        <input
                                                            type="checkbox"
                                                            checked={selectedDocumentIds.includes(document.id)}
                                                            onChange={() => toggleDocumentSelection(document.id)}
                                                            disabled={asking || loadingHistory}
                                                        />

                                                        <span className="document-picker-icon">
                                                            <FileText size={18} strokeWidth={1.8} />
                                                        </span>

                                                        <span className="document-picker-info">
                                                            <strong>{document.filename}</strong>
                                                            <small>
                                                                {document.pages.length} pages · {document.chunks_count} chunks
                                                            </small>
                                                        </span>

                                                        <span className="document-check">
                                                            {selectedDocumentIds.includes(document.id) ? "✓" : ""}
                                                        </span>
                                                    </label>
                                                ))}
                                            </div>
                                        ) : (
                                            <p className="document-picker-empty">
                                                No documents uploaded yet. Upload a PDF to get started.
                                            </p>
                                        )}

                                        <div className="document-modal-footer">
                                            <button
                                                type="button"
                                                className="document-modal-apply"
                                                onClick={() => setDocumentModalOpen(false)}
                                            >
                                                Apply Selection
                                            </button>
                                        </div>
                                    </div>
                                </div>
                            )}
                        </div>



                        {/* CHAT MESSAGES */}

                        <div className="chat-area">

                            {loadingHistory && (
                                <p>Loading conversation...</p>
                            )}

                            {!loadingHistory &&
                                messages.length === 0 && (
                                    <>
                                        <div className="assistant-message">
                                            <span className="assistant-icon">
                                                <Sparkles size={22} strokeWidth={1.8} color="#3978F6" />
                                            </span>

                                            <div>
                                                <strong>NEXORA</strong>

                                                <p>
                                                    Hello! Ask questions using
                                                    your uploaded documents.
                                                    Your conversation history
                                                    will be saved automatically.
                                                </p>
                                            </div>
                                        </div>

                                        <div className="suggestion-label">
                                            TRY ASKING
                                        </div>

                                        <button
                                            className="suggestion"
                                            type="button"
                                            onClick={() =>
                                                setQuestion(
                                                    "Summarize the key points in my documents."
                                                )
                                            }
                                        >
                                            Summarize my documents
                                            <span>↗</span>
                                        </button>

                                        <button
                                            className="suggestion"
                                            type="button"
                                            onClick={() =>
                                                setQuestion(
                                                    "What are the most important findings?"
                                                )
                                            }
                                        >
                                            Find the most important findings
                                            <span>↗</span>
                                        </button>
                                    </>
                                )}

                            {messages.map((message) => (
                                <div
                                    key={message.id}
                                    className={
                                        message.role === "user"
                                            ? "user-message"
                                            : "assistant-message"
                                    }
                                >

                                    {message.role === "assistant" && (
                                        <div className="assistant-avatar">
                                            <Sparkles size={20} strokeWidth={1.8} />
                                        </div>
                                    )}

                                    <div className="message-content">

                                        <strong>
                                            {message.role === "user"
                                                ? "You"
                                                : "NEXORA"}
                                        </strong>

                                        <div className="answer-content">
                                            <ReactMarkdown
                                                remarkPlugins={[remarkGfm]}
                                            >
                                                {message.content.replace(
                                                    /\\([*_`~])/g,
                                                    "$1"
                                                )}
                                            </ReactMarkdown>
                                        </div>

                                        {message.role === "assistant" &&
                                            message.sources &&
                                            message.sources.length > 0 && (
                                                <div className="sources-section">
                                                    <h4>Sources</h4>

                                                    {message.sources.map(
                                                        (source, index) => (
                                                            <div
                                                                className="source-item"
                                                                key={`${source.source}-${source.page}-${index}`}
                                                            >
                                                                <div className="source-title">
                                                                    <span>▤</span>

                                                                    <strong>
                                                                        {source.source}
                                                                    </strong>

                                                                    <span className="source-page">
                                                                        Page {source.page}
                                                                    </span>
                                                                </div>

                                                                <p>
                                                                    {source.snippet}
                                                                </p>
                                                            </div>
                                                        )
                                                    )}
                                                </div>
                                            )}

                                    </div>

                                </div>
                            ))}

                            {asking && (
                                <p className="privacy-note">
                                    RAG Assistant is thinking...
                                </p>
                            )}

                        </div>

                        {/* QUESTION INPUT */}


                        {chatFile && (
                            <div className="chat-file-preview">
                                <div className="chat-file-info">
                                    <Paperclip size={18} />

                                    <div>
                                        <strong>{chatFile.name}</strong>
                                        <small>
                                            PDF · {(chatFile.size / 1024 / 1024).toFixed(2)} MB
                                        </small>
                                    </div>
                                </div>

                                <button
                                    type="button"
                                    onClick={() => {
                                        setChatFile(null);

                                        if (chatFileInputRef.current) {
                                            chatFileInputRef.current.value = "";
                                        }
                                    }}
                                    title="Remove attachment"
                                >
                                    ×
                                </button>
                            </div>
                        )}



                        <form
                            className="question-form"
                            onSubmit={(event) => {
                                event.preventDefault();
                                handleAskQuestion();
                            }}
                        >
                            {/* Hidden PDF input */}
                            <input
                                ref={chatFileInputRef}
                                type="file"
                                accept=".pdf,application/pdf"
                                hidden
                                onChange={(event) => {
                                    const file = event.target.files?.[0];

                                    if (!file) return;

                                    if (file.type !== "application/pdf") {
                                        setQueryError("Please select a PDF file.");
                                        event.target.value = "";
                                        return;
                                    }

                                    setChatFile(file);
                                    setQueryError("");
                                }}
                            />

                            {/* Attachment button */}
                            <button
                                type="button"
                                className="attach-button"
                                onClick={() => chatFileInputRef.current?.click()}
                                disabled={asking || loadingHistory}
                                title="Attach PDF"
                            >
                                <Paperclip size={19} />
                            </button>

                            <input
                                value={question}
                                onChange={(event) =>
                                    setQuestion(event.target.value)
                                }
                                placeholder="Ask a question about your documents..."
                                aria-label="Ask a question"
                                disabled={asking || loadingHistory}
                            />

                            <button
                                type="submit"
                                disabled={
                                    (!question.trim() && !chatFile) ||
                                    asking ||
                                    loadingHistory
                                }
                            >
                                {asking ? "..." : "↑"}
                            </button>
                        </form>

                        {queryError && (
                            <div
                                className="query-error"
                                role="alert"
                            >
                                <strong>Unable to get an answer</strong>
                                <p>{queryError}</p>
                            </div>
                        )}

                    </section>

                </div>

                {/* FOOTER */}

                <footer className="footer">
                    <span>NEXORA</span>
                    <span>Your knowledge. Intelligent answers</span>
                </footer>

            </section>

        </main>
    );
}
