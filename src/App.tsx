import { useEffect, useMemo, useRef, useState } from 'react'
import './App.css'

type ExpertiseTrack =
  | 'general'
  | 'family'
  | 'employment'
  | 'immigration'
  | 'housing'
  | 'business'

type Lawyer = {
  id: number
  name: string
  title: string
  tracks: ExpertiseTrack[]
}

type Message = {
  id: number
  role: 'user' | 'lawyer' | 'system'
  text: string
}

type UploadedDoc = {
  id: number
  name: string
  size: number
  createdAt?: string
}

type FormFieldModel = {
  name: string
  type: 'text' | 'checkbox' | 'dropdown' | 'optionlist' | 'radiogroup'
  value: string | boolean
  options?: string[]
}

type AuthUser = {
  id: number
  email: string
  role: 'client' | 'lawyer' | 'admin'
}

const API_BASE =
  (import.meta as unknown as { env?: { VITE_API_BASE_URL?: string } }).env
    ?.VITE_API_BASE_URL ?? 'http://localhost:4000'

const lawyers: Lawyer[] = [
  {
    id: 1,
    name: 'Ava Thompson',
    title: 'Family & Housing Attorney',
    tracks: ['family', 'housing', 'general'],
  },
  {
    id: 2,
    name: 'Ethan Patel',
    title: 'Employment & Business Attorney',
    tracks: ['employment', 'business', 'general'],
  },
  {
    id: 3,
    name: 'Mia Rodriguez',
    title: 'Immigration Attorney',
    tracks: ['immigration', 'general'],
  },
]

const governmentFormLinks = [
  {
    name: 'IRS Form W-9',
    url: 'https://www.irs.gov/pub/irs-pdf/fw9.pdf',
  },
  {
    name: 'USCIS Form I-9',
    url: 'https://www.uscis.gov/sites/default/files/document/forms/i-9.pdf',
  },
  {
    name: 'IRS Form W-4',
    url: 'https://www.irs.gov/pub/irs-pdf/fw4.pdf',
  },
]

function downloadBlob(bytes: Uint8Array, filename: string) {
  const blob = new Blob([Uint8Array.from(bytes)], { type: 'application/pdf' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  anchor.click()
  URL.revokeObjectURL(url)
}

function inferTrackFromQuestion(question: string): ExpertiseTrack {
  const lower = question.toLowerCase()
  if (/(divorce|custody|child|marriage|spouse)/.test(lower)) return 'family'
  if (/(job|workplace|fired|harassment|wage|salary|employer)/.test(lower)) {
    return 'employment'
  }
  if (/(visa|green card|immigration|deport|citizenship|asylum)/.test(lower)) {
    return 'immigration'
  }
  if (/(rent|landlord|tenant|evict|lease|housing)/.test(lower)) return 'housing'
  if (/(contract|llc|startup|incorporat|business|nda)/.test(lower)) {
    return 'business'
  }
  return 'general'
}

const loadPdfLib = () => import('pdf-lib')

function mapRole(input: string): 'user' | 'lawyer' | 'system' {
  if (input === 'lawyer' || input === 'system') return input
  return 'user'
}

function App() {
  const [selectedTrack, setSelectedTrack] = useState<ExpertiseTrack>('general')
  const [question, setQuestion] = useState('')
  const [messages, setMessages] = useState<Message[]>([
    {
      id: 1,
      role: 'system',
      text: 'Welcome to Legal View. Sign in to use persisted lawyer threads and document storage.',
    },
  ])

  const [uploadedDocs, setUploadedDocs] = useState<UploadedDoc[]>([])

  const [authEmail, setAuthEmail] = useState('')
  const [authPassword, setAuthPassword] = useState('')
  const [authRole, setAuthRole] = useState<'client' | 'lawyer'>('client')
  const [authError, setAuthError] = useState('')
  const [authToken, setAuthToken] = useState(localStorage.getItem('legal_view_token') ?? '')
  const [authUser, setAuthUser] = useState<AuthUser | null>(null)
  const [activeThreadId, setActiveThreadId] = useState<number | null>(null)

  const [partyAName, setPartyAName] = useState('Party A')
  const [partyBName, setPartyBName] = useState('Party B')
  const [terms, setTerms] = useState(
    'Both parties agree to the terms and conditions outlined in this agreement.',
  )

  const [uploadedPdfName, setUploadedPdfName] = useState('')
  const [uploadedPdfBytes, setUploadedPdfBytes] = useState<ArrayBuffer | null>(null)
  const [fillableFields, setFillableFields] = useState<FormFieldModel[]>([])

  const [cameraActive, setCameraActive] = useState(false)
  const [capturedImage, setCapturedImage] = useState('')
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const streamRef = useRef<MediaStream | null>(null)

  const availableLawyerTracks = useMemo(
    () => Array.from(new Set(lawyers.flatMap((lawyer) => lawyer.tracks))),
    [],
  )

  useEffect(() => {
    return () => {
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((track) => track.stop())
      }
    }
  }, [])

  const apiRequest = async (path: string, options: RequestInit = {}) => {
    const headers = new Headers(options.headers ?? {})
    if (!headers.has('Content-Type') && !(options.body instanceof FormData)) {
      headers.set('Content-Type', 'application/json')
    }
    if (authToken) {
      headers.set('Authorization', `Bearer ${authToken}`)
    }

    const response = await fetch(`${API_BASE}${path}`, {
      ...options,
      headers,
    })

    const payload = await response.json().catch(() => ({}))
    if (!response.ok) {
      throw new Error(payload.error || 'Request failed')
    }
    return payload
  }

  const loadUploads = async () => {
    if (!authToken) return
    const payload = await apiRequest('/api/uploads')
    const docs: UploadedDoc[] = (payload.uploads ?? []).map(
      (item: {
        id: number
        originalName: string
        size: number
        createdAt?: string
      }) => ({
        id: item.id,
        name: item.originalName,
        size: item.size,
        createdAt: item.createdAt,
      }),
    )
    setUploadedDocs(docs)
  }

  const loadLatestThread = async () => {
    if (!authToken) return
    const payload = await apiRequest('/api/chats')
    const latest = (payload.threads ?? [])[0]
    if (!latest) return
    setActiveThreadId(latest.id)

    const messagesPayload = await apiRequest(`/api/chats/${latest.id}/messages`)
    const nextMessages: Message[] = (messagesPayload.messages ?? []).map(
      (item: { id: number; role: string; text: string }) => ({
        id: item.id,
        role: mapRole(item.role),
        text: item.text,
      }),
    )
    setMessages(nextMessages)
  }

  useEffect(() => {
    if (!authToken) {
      localStorage.removeItem('legal_view_token')
      setAuthUser(null)
      return
    }

    localStorage.setItem('legal_view_token', authToken)
    ;(async () => {
      try {
        const mePayload = await apiRequest('/api/auth/me')
        setAuthUser(mePayload.user)
        await loadUploads()
        await loadLatestThread()
      } catch {
        setAuthToken('')
        setAuthUser(null)
      }
    })()
  }, [authToken])

  const chooseLawyer = (track: ExpertiseTrack, text: string) => {
    const inferredTrack = track === 'general' ? inferTrackFromQuestion(text) : track
    return lawyers.find((lawyer) => lawyer.tracks.includes(inferredTrack)) ?? lawyers[0]
  }

  const handleAuth = async (mode: 'register' | 'login') => {
    setAuthError('')
    try {
      const payload = await fetch(`${API_BASE}/api/auth/${mode}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: authEmail,
          password: authPassword,
          role: mode === 'register' ? authRole : undefined,
        }),
      }).then((response) => response.json().then((data) => ({ response, data })))

      if (!payload.response.ok) {
        throw new Error(payload.data.error || 'Authentication failed')
      }

      setAuthToken(payload.data.token)
      setAuthUser(payload.data.user)
      setAuthPassword('')
    } catch (error) {
      setAuthError(error instanceof Error ? error.message : 'Authentication failed')
    }
  }

  const handleLogout = () => {
    setAuthToken('')
    setAuthUser(null)
    setActiveThreadId(null)
    setUploadedDocs([])
    setMessages([
      {
        id: Date.now(),
        role: 'system',
        text: 'Logged out. Sign in again to continue persisted chat and uploads.',
      },
    ])
  }

  const handleAskLawyer = async () => {
    const cleaned = question.trim()
    if (!cleaned) return

    if (!authToken) {
      const assignedLawyer = chooseLawyer(selectedTrack, cleaned)
      const detectedTrack =
        selectedTrack === 'general' ? inferTrackFromQuestion(cleaned) : selectedTrack

      const userMessage: Message = {
        id: Date.now(),
        role: 'user',
        text: cleaned,
      }

      const lawyerMessage: Message = {
        id: Date.now() + 1,
        role: 'lawyer',
        text: `${assignedLawyer.name} (${assignedLawyer.title})\n\nTrack detected: ${detectedTrack}.\n\nThis is local demo mode. Sign in to save attorney threads to the database.`,
      }

      setMessages((current) => [...current, userMessage, lawyerMessage])
      setQuestion('')
      return
    }

    try {
      const payload = await apiRequest('/api/chats/message', {
        method: 'POST',
        body: JSON.stringify({
          track: selectedTrack,
          question: cleaned,
          threadId: activeThreadId,
        }),
      })

      setActiveThreadId(payload.threadId)
      const nextMessages: Message[] = (payload.messages ?? []).map(
        (item: { id: number; role: string; text: string }) => ({
          id: item.id,
          role: mapRole(item.role),
          text: item.text,
        }),
      )
      setMessages(nextMessages)
      setQuestion('')
    } catch (error) {
      setMessages((current) => [
        ...current,
        {
          id: Date.now(),
          role: 'system',
          text: `Could not send message: ${error instanceof Error ? error.message : 'unknown error'}`,
        },
      ])
    }
  }

  const handleDocumentUpload = async (files: FileList | null) => {
    if (!files) return

    if (!authToken) {
      const newDocs: UploadedDoc[] = Array.from(files).map((file) => ({
        id: Date.now() + Math.random(),
        name: file.name,
        size: file.size,
      }))
      setUploadedDocs((current) => [...current, ...newDocs])
      return
    }

    const formData = new FormData()
    Array.from(files).forEach((file) => {
      formData.append('documents', file)
    })

    try {
      await apiRequest('/api/uploads', {
        method: 'POST',
        body: formData,
      })
      await loadUploads()
    } catch (error) {
      setMessages((current) => [
        ...current,
        {
          id: Date.now(),
          role: 'system',
          text: `Upload failed: ${error instanceof Error ? error.message : 'unknown error'}`,
        },
      ])
    }
  }

  const createAgreementTemplate = async () => {
    const { PDFDocument } = await loadPdfLib()
    const pdfDoc = await PDFDocument.create()
    const page = pdfDoc.addPage([612, 792])
    const { width, height } = page.getSize()
    const form = pdfDoc.getForm()

    page.drawText('Legal Agreement Template', { x: 50, y: height - 60, size: 22 })
    page.drawText('Date', { x: 50, y: height - 105, size: 12 })
    page.drawText('Party A', { x: 50, y: height - 145, size: 12 })
    page.drawText('Party B', { x: 50, y: height - 185, size: 12 })
    page.drawText('Terms', { x: 50, y: height - 225, size: 12 })
    page.drawText('Party A Signature', { x: 50, y: 170, size: 12 })
    page.drawText('Party B Signature', { x: 320, y: 170, size: 12 })

    const dateField = form.createTextField('agreement_date')
    dateField.setText(new Date().toISOString().slice(0, 10))
    dateField.addToPage(page, { x: 120, y: height - 115, width: 180, height: 20 })

    const partyAField = form.createTextField('party_a_name')
    partyAField.setText(partyAName)
    partyAField.addToPage(page, { x: 120, y: height - 155, width: 250, height: 20 })

    const partyBField = form.createTextField('party_b_name')
    partyBField.setText(partyBName)
    partyBField.addToPage(page, { x: 120, y: height - 195, width: 250, height: 20 })

    const termsField = form.createTextField('agreement_terms')
    termsField.enableMultiline()
    termsField.setText(terms)
    termsField.addToPage(page, { x: 50, y: height - 460, width: width - 100, height: 220 })

    const partyASignField = form.createTextField('party_a_signature')
    partyASignField.addToPage(page, { x: 50, y: 140, width: 220, height: 25 })

    const partyBSignField = form.createTextField('party_b_signature')
    partyBSignField.addToPage(page, { x: 320, y: 140, width: 220, height: 25 })

    const bytes = await pdfDoc.save()
    downloadBlob(bytes, 'legal-agreement-template.pdf')
  }

  const handleGovernmentPdfUpload = async (file: File | null) => {
    if (!file) return
    const {
      PDFCheckBox,
      PDFDocument,
      PDFDropdown,
      PDFOptionList,
      PDFRadioGroup,
      PDFTextField,
    } = await loadPdfLib()
    const bytes = await file.arrayBuffer()
    const pdfDoc = await PDFDocument.load(bytes)
    const fields = pdfDoc.getForm().getFields()

    const mappedFields = fields.reduce<FormFieldModel[]>((acc, field) => {
      if (field instanceof PDFTextField) {
        acc.push({
          name: field.getName(),
          type: 'text' as const,
          value: field.getText() ?? '',
        })
      }
      if (field instanceof PDFCheckBox) {
        acc.push({
          name: field.getName(),
          type: 'checkbox' as const,
          value: field.isChecked(),
        })
      }
      if (field instanceof PDFDropdown) {
        const selected = field.getSelected()?.[0] ?? ''
        acc.push({
          name: field.getName(),
          type: 'dropdown' as const,
          value: selected,
          options: field.getOptions(),
        })
      }
      if (field instanceof PDFOptionList) {
        const selected = field.getSelected()?.[0] ?? ''
        acc.push({
          name: field.getName(),
          type: 'optionlist' as const,
          value: selected,
          options: field.getOptions(),
        })
      }
      if (field instanceof PDFRadioGroup) {
        acc.push({
          name: field.getName(),
          type: 'radiogroup' as const,
          value: field.getSelected() ?? '',
        })
      }
      return acc
    }, [])

    setUploadedPdfName(file.name)
    setUploadedPdfBytes(bytes)
    setFillableFields(mappedFields)
  }

  const fillAndDownloadUploadedPdf = async () => {
    if (!uploadedPdfBytes || !fillableFields.length) return

    const { PDFDocument } = await loadPdfLib()
    const pdfDoc = await PDFDocument.load(uploadedPdfBytes)
    const form = pdfDoc.getForm()

    fillableFields.forEach((field) => {
      try {
        if (field.type === 'text') {
          form.getTextField(field.name).setText(String(field.value || ''))
        }
        if (field.type === 'checkbox') {
          const checkbox = form.getCheckBox(field.name)
          if (field.value) checkbox.check()
          else checkbox.uncheck()
        }
        if (field.type === 'dropdown') {
          form.getDropdown(field.name).select(String(field.value || ''))
        }
        if (field.type === 'optionlist') {
          form.getOptionList(field.name).select(String(field.value || ''))
        }
        if (field.type === 'radiogroup') {
          const selected = String(field.value || '')
          if (selected) form.getRadioGroup(field.name).select(selected)
        }
      } catch {
      }
    })

    const bytes = await pdfDoc.save()
    const outputName = uploadedPdfName.replace(/\.pdf$/i, '') || 'filled-form'
    downloadBlob(bytes, `${outputName}-filled.pdf`)
  }

  const startCamera = async () => {
    if (!navigator.mediaDevices?.getUserMedia) {
      alert('Camera access is not supported on this device/browser.')
      return
    }

    const stream = await navigator.mediaDevices.getUserMedia({
      video: {
        facingMode: 'user',
        width: { ideal: 1280 },
        height: { ideal: 720 },
      },
      audio: false,
    })

    streamRef.current = stream
    if (videoRef.current) {
      videoRef.current.srcObject = stream
    }
    setCameraActive(true)
  }

  const stopCamera = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop())
      streamRef.current = null
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null
    }
    setCameraActive(false)
  }

  const capturePhoto = () => {
    if (!videoRef.current || !canvasRef.current) return

    const canvas = canvasRef.current
    canvas.width = videoRef.current.videoWidth || 1280
    canvas.height = videoRef.current.videoHeight || 720

    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.drawImage(videoRef.current, 0, 0, canvas.width, canvas.height)
    setCapturedImage(canvas.toDataURL('image/png'))
  }

  return (
    <main className="app-shell">
      <header className="app-header">
        <h1>Legal View</h1>
        <p>
          Legal workflow MVP: lawyer guidance, document upload, fillable/signable PDFs,
          government forms, and webcam support for desktop + mobile browsers.
        </p>
      </header>

      <section className="panel">
        <h2>1) Account & Role Access</h2>
        <div className="row">
          <label htmlFor="authEmail">Email</label>
          <input
            id="authEmail"
            value={authEmail}
            onChange={(event) => setAuthEmail(event.target.value)}
            placeholder="you@example.com"
          />
        </div>
        <div className="row">
          <label htmlFor="authPassword">Password</label>
          <input
            id="authPassword"
            type="password"
            value={authPassword}
            onChange={(event) => setAuthPassword(event.target.value)}
          />
        </div>
        <div className="row">
          <label htmlFor="authRole">Register role</label>
          <select
            id="authRole"
            value={authRole}
            onChange={(event) => setAuthRole(event.target.value as 'client' | 'lawyer')}
          >
            <option value="client">client</option>
            <option value="lawyer">lawyer</option>
          </select>
        </div>
        <div className="camera-actions">
          <button onClick={() => handleAuth('register')}>Register</button>
          <button onClick={() => handleAuth('login')}>Login</button>
          <button onClick={handleLogout}>Logout</button>
        </div>
        {authError ? <p>{authError}</p> : null}
        <p>
          Session: {authUser ? `${authUser.email} (${authUser.role})` : 'Not authenticated'}
        </p>
      </section>

      <section className="panel">
        <h2>2) Ask for Legal Advice</h2>
        <div className="row">
          <label htmlFor="track">Law track</label>
          <select
            id="track"
            value={selectedTrack}
            onChange={(event) => setSelectedTrack(event.target.value as ExpertiseTrack)}
          >
            {availableLawyerTracks.map((track) => (
              <option key={track} value={track}>
                {track}
              </option>
            ))}
          </select>
        </div>
        <div className="row">
          <label htmlFor="question">Question</label>
          <textarea
            id="question"
            rows={4}
            value={question}
            onChange={(event) => setQuestion(event.target.value)}
            placeholder="Example: My landlord gave me a 3-day notice. What should I gather before responding?"
          />
        </div>
        <button onClick={handleAskLawyer}>Send to Lawyer</button>

        <div className="messages">
          {messages.map((message) => (
            <article key={message.id} className={`message ${message.role}`}>
              <strong>{message.role.toUpperCase()}</strong>
              <p>{message.text}</p>
            </article>
          ))}
        </div>
      </section>

      <section className="panel">
        <h2>3) Upload Supporting Documents</h2>
        <input
          type="file"
          multiple
          onChange={(event) => handleDocumentUpload(event.target.files)}
        />

        <ul className="docs-list">
          {uploadedDocs.length === 0 ? (
            <li>No documents uploaded yet.</li>
          ) : (
            uploadedDocs.map((doc) => (
              <li key={doc.id}>
                {doc.name} ({Math.ceil(doc.size / 1024)} KB)
              </li>
            ))
          )}
        </ul>
      </section>

      <section className="panel">
        <h2>4) Fillable & Signable PDF Templates</h2>
        <div className="grid-two">
          <div>
            <div className="row">
              <label htmlFor="partyA">Party A name</label>
              <input
                id="partyA"
                value={partyAName}
                onChange={(event) => setPartyAName(event.target.value)}
              />
            </div>
            <div className="row">
              <label htmlFor="partyB">Party B name</label>
              <input
                id="partyB"
                value={partyBName}
                onChange={(event) => setPartyBName(event.target.value)}
              />
            </div>
            <div className="row">
              <label htmlFor="terms">Terms</label>
              <textarea
                id="terms"
                rows={5}
                value={terms}
                onChange={(event) => setTerms(event.target.value)}
              />
            </div>
            <button onClick={createAgreementTemplate}>Download Fillable Agreement PDF</button>
          </div>

          <div>
            <h3>Direct Government Forms</h3>
            <ul className="link-list">
              {governmentFormLinks.map((form) => (
                <li key={form.name}>
                  <a href={form.url} target="_blank" rel="noreferrer">
                    {form.name}
                  </a>
                </li>
              ))}
            </ul>

            <div className="row">
              <label htmlFor="govUpload">Upload fillable government PDF</label>
              <input
                id="govUpload"
                type="file"
                accept="application/pdf"
                onChange={(event) =>
                  handleGovernmentPdfUpload(event.target.files?.[0] ?? null)
                }
              />
            </div>
          </div>
        </div>

        {fillableFields.length > 0 && (
          <div className="fillable-area">
            <h3>Fill Uploaded Form: {uploadedPdfName}</h3>
            {fillableFields.map((field, index) => (
              <div className="row" key={`${field.name}-${index}`}>
                <label>{field.name}</label>
                {field.type === 'checkbox' ? (
                  <input
                    type="checkbox"
                    checked={Boolean(field.value)}
                    onChange={(event) => {
                      const checked = event.target.checked
                      setFillableFields((current) =>
                        current.map((item) =>
                          item.name === field.name ? { ...item, value: checked } : item,
                        ),
                      )
                    }}
                  />
                ) : (
                  <input
                    value={String(field.value || '')}
                    list={field.options?.length ? `${field.name}-options` : undefined}
                    onChange={(event) => {
                      const value = event.target.value
                      setFillableFields((current) =>
                        current.map((item) =>
                          item.name === field.name ? { ...item, value } : item,
                        ),
                      )
                    }}
                  />
                )}
                {field.options?.length ? (
                  <datalist id={`${field.name}-options`}>
                    {field.options.map((option) => (
                      <option key={`${field.name}-${option}`} value={option} />
                    ))}
                  </datalist>
                ) : null}
              </div>
            ))}

            <button onClick={fillAndDownloadUploadedPdf}>Download Filled PDF</button>
          </div>
        )}
      </section>

      <section className="panel">
        <h2>5) Webcam Capture (Mobile + PC)</h2>
        <div className="camera-actions">
          <button onClick={startCamera} disabled={cameraActive}>
            Start Camera
          </button>
          <button onClick={capturePhoto} disabled={!cameraActive}>
            Capture Photo
          </button>
          <button onClick={stopCamera} disabled={!cameraActive}>
            Stop Camera
          </button>
        </div>

        <video ref={videoRef} autoPlay playsInline muted className="camera-preview" />
        <canvas ref={canvasRef} className="hidden-canvas" />

        {capturedImage && (
          <div className="capture-result">
            <h3>Captured image</h3>
            <img src={capturedImage} alt="Captured from webcam" />
          </div>
        )}
      </section>
    </main>
  )
}

export default App