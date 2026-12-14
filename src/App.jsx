import { useEffect, useMemo, useState } from "react";
import "./App.css";
import {
  collection,
  doc,
  onSnapshot,
  setDoc,
  deleteDoc
} from "firebase/firestore";
import { auth, db } from "./firebase";
import {
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signOut
} from "firebase/auth";
import { uploadToCloudinary } from "./cloudinary";
// IndexedDB keeps order details and image files (product + delivery photos)
// safely across browser refreshes.
const ORDER_DB_NAME = "fathima-stores-db";
const ORDER_STORE_NAME = "orders";

function openOrdersDatabase() {
  return new Promise((resolve, reject) => {
    const request = window.indexedDB.open(ORDER_DB_NAME, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(ORDER_STORE_NAME)) {
        db.createObjectStore(ORDER_STORE_NAME, { keyPath: "key" });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function readSavedOrders() {
  const db = await openOrdersDatabase();
  return new Promise((resolve, reject) => {
    const request = db.transaction(ORDER_STORE_NAME, "readonly")
      .objectStore(ORDER_STORE_NAME).get("all-orders");
    request.onsuccess = () => { db.close(); resolve(request.result?.value || []); };
    request.onerror = () => { db.close(); reject(request.error); };
  });
}

async function writeSavedOrders(orders) {
  const db = await openOrdersDatabase();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(ORDER_STORE_NAME, "readwrite");
    transaction.objectStore(ORDER_STORE_NAME).put({ key: "all-orders", value: orders });
    transaction.oncomplete = () => { db.close(); resolve(); };
    transaction.onerror = () => { db.close(); reject(transaction.error); };
    transaction.onabort = () => { db.close(); reject(transaction.error); };
  });
}

const emptyProduct = () => ({
  brand: "",
  name: "",
  price: "",
  discount: "0",
  photos: [],
});

const emptyCustomer = () => ({
  name: "",
  phone: "",
  address: "",
  salesman: "",
  deliveryDate: "",
});
function getPhotoSrc(photo) {
  if (!photo) return "";

  if (typeof photo === "string") {
    return photo;
  }

  if (photo instanceof Blob) {
    return URL.createObjectURL(photo);
  }

  if (typeof photo === "object") {
    return photo.url || photo.secure_url || photo.src || "";
  }

  return "";
}
function App() {
  const [page, setPage] = useState("dashboard");
  const [orders, setOrders] = useState([]);
  const [ordersLoaded, setOrdersLoaded] = useState(false);
  const [cloudLoaded, setCloudLoaded] = useState(false);
const [user, setUser] = useState(null);
const [authLoading, setAuthLoading] = useState(true);
const [loginEmail, setLoginEmail] = useState("");
const [loginPassword, setLoginPassword] = useState("");
const [loginError, setLoginError] = useState("");

useEffect(() => {
  const unsubscribe = onAuthStateChanged(auth, (currentUser) => {
    setUser(currentUser);
    setAuthLoading(false);
  });

  return unsubscribe;
}, []);

const handleLogin = async (event) => {
  event.preventDefault();
  setLoginError("");

  try {
    await signInWithEmailAndPassword(auth, loginEmail, loginPassword);
  } catch (error) {
    setLoginError("Login failed. Email or password சரிபார்க்கவும்.");
  }
};

const handleLogout = async () => {
  await signOut(auth);
};
  useEffect(() => {
    let active = true;
    readSavedOrders()
      .then((savedOrders) => {
        if (active) setOrders(Array.isArray(savedOrders) ? savedOrders : []);
      })
      .catch((error) => {
        console.error("Could not load saved orders:", error);
        if (active) alert("Saved orders load ஆகவில்லை. Browser storage permission check செய்யவும்.");
      })
      .finally(() => { if (active) setOrdersLoaded(true); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!ordersLoaded) return;
    writeSavedOrders(orders).catch((error) => {
      console.error("Could not save orders:", error);
      alert("Orders save ஆகவில்லை. Browser storage full ஆக இருக்கலாம்.");
    });
  }, [orders, ordersLoaded]);
  useEffect(() => {
  if (!user || !ordersLoaded) return;

  const unsubscribe = onSnapshot(
    collection(db, "orders"),
    async (snapshot) => {
      try {
        const localOrders = await readSavedOrders();

        if (snapshot.empty) {
          const batchOrders = localOrders || [];

          for (const order of batchOrders) {
          const { deliveryPhoto, ...orderWithoutPhoto } = order;

const cloudOrder = {
  ...orderWithoutPhoto,
  products: (order.products || []).map((p) => {
    const { photos, ...productWithoutPhotos } = p;
    return {
      ...productWithoutPhotos,
      photos: []
    };
  })
};

            await setDoc(doc(db, "orders", order.id), cloudOrder);
          }

          setOrders(batchOrders);
        } else {
          const localById = new Map(
            (localOrders || []).map((o) => [o.id, o])
          );

          const remoteOrders = snapshot.docs.map((item) => {
            const remote = item.data();
            const local = localById.get(remote.id);

            return {
              ...remote,
              products: (remote.products || []).map((p, i) => ({
                ...p,
                photos: p.photos || local?.products?.[i]?.photos || []
              })),
              deliveryPhoto: remote.deliveryPhoto || local?.deliveryPhoto || null
            };
          });

          setOrders(remoteOrders);
        }

        setCloudLoaded(true);
      } catch (error) {
        console.error("Firestore load error:", error);
        alert("Cloud orders load ஆகவில்லை. மீண்டும் முயற்சிக்கவும்.");
      }
    },
    (error) => {
      console.error("Firestore connection error:", error);
      alert("Firestore connection error. Firebase Rules சரிபார்க்கவும்.");
    }
  );

  return unsubscribe;
}, [user, ordersLoaded]);

  // Save every order to Firestore so the same orders appear on other devices.
  useEffect(() => {
    if (!user || !cloudLoaded) return;

    const saveOrdersToCloud = async () => {
      try {
        for (const order of orders) {
          const cloudOrder = {
  ...order,
  products: (order.products || []).map((product) => ({
    ...product,
    photos: (product.photos || []).filter(
      (photo) => typeof photo === "string"
    )
  })),
  deliveryPhoto:
    typeof order.deliveryPhoto === "string"
      ? order.deliveryPhoto
      : null
};

await setDoc(
  doc(db, "orders", order.id),
  cloudOrder
);
        }
      } catch (error) {
        console.error("Cloud save error:", error);
        alert("Order Cloud-ல் save ஆகவில்லை. Internet connection சரிபார்க்கவும்.");
      }
    };

    saveOrdersToCloud();
  }, [orders, user, cloudLoaded]);

  const [customer, setCustomer] = useState(emptyCustomer);
  const [products, setProducts] = useState([emptyProduct()]);
  const [paymentMethod, setPaymentMethod] = useState("full");
  const [advancePayment, setAdvancePayment] = useState("");
  const [thankYouOrder, setThankYouOrder] = useState(null);
  const [showHistoryReport, setShowHistoryReport] = useState(false);

  const money = (amount) =>
    Number(amount || 0).toLocaleString("en-IN", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });

  const subtotal = products.reduce((sum, p) => sum + Number(p.price || 0), 0);
  const totalDiscount = products.reduce(
    (sum, p) => sum + (Number(p.price || 0) * Number(p.discount || 0)) / 100,
    0
  );
  const grandTotal = Math.max(0, subtotal - totalDiscount);
  const enteredAdvance = Number(advancePayment || 0);
  const paidAmount =
    paymentMethod === "full"
      ? grandTotal
      : Math.min(Math.max(enteredAdvance, 0), grandTotal);
  const balanceAmount = Math.max(0, grandTotal - paidAmount);
  const paymentStatus =
    paidAmount >= grandTotal && grandTotal > 0
      ? "Paid"
      : paidAmount > 0
        ? "Partially Paid"
        : "Pending";

  const updateCustomer = (field, value) =>
    setCustomer((current) => ({ ...current, [field]: value }));

  const updateProduct = (index, field, value) =>
    setProducts((current) =>
      current.map((p, i) => (i === index ? { ...p, [field]: value } : p))
    );

  const addProduct = () => setProducts((current) => [...current, emptyProduct()]);
  const removeProduct = (index) =>
    setProducts((current) => current.filter((_, i) => i !== index));

const saveOrder = async (event) => {
    event.preventDefault();

    if (
      !customer.name.trim() ||
      !customer.phone.trim() ||
      !customer.address.trim() ||
      !customer.salesman.trim() ||
      !customer.deliveryDate
    ) {
      alert("Please fill all customer details.");
      return;
    }

    if (
      products.length === 0 ||
      products.some(
        (p) =>
          !p.brand.trim() ||
          !p.name.trim() ||
          p.price === "" ||
          Number(p.price) < 0 ||
          p.photos.length < 2 ||
          p.photos.length > 5
      )
    ) {
      alert("Each product needs brand, name, price and 2 to 5 photos.");
      return;
    }

    if (paymentMethod === "advance" && enteredAdvance > grandTotal) {
      alert("Advance payment cannot be greater than the bill total.");
      return;
    }
    if (paymentMethod === "advance" && enteredAdvance < 0) {
      alert("Advance payment cannot be negative.");
      return;
    }
let productsWithCloudPhotos;

try {
  productsWithCloudPhotos = await Promise.all(
    products.map(async (product) => ({
      ...product,
      photos: await Promise.all(
        product.photos.map((photo) =>
          typeof photo === "string"
            ? photo
            : uploadToCloudinary(photo)
        )
      ),
    }))
  );
} catch (error) {
  console.error("Photo upload error:", error);
  alert("Product photo upload ஆகவில்லை. மீண்டும் முயற்சிக்கவும்.");
  return;
}
    const newOrder = {
      id: "ORD" + Date.now().toString().slice(-6),
      customer: { ...customer },
      products: productsWithCloudPhotos,
      billing: {
        subtotal,
        totalDiscount,
        grandTotal,
        paymentMethod,
        paidAmount,
        balanceAmount,
        paymentStatus,
      },
      status: "Pending",
      date: new Date().toLocaleDateString("en-IN"),
    };

    setOrders((current) => [...current, newOrder]);
    alert("Order saved successfully!");
    setCustomer(emptyCustomer());
    setProducts([emptyProduct()]);
    setPaymentMethod("full");
    setAdvancePayment("");
    setPage("active");
  };

  const changeStatus = (id, status, deliveryPhoto = null) =>
    setOrders((current) =>
      current.map((order) => (order.id === id ? { ...order, status, ...(deliveryPhoto ? { deliveryPhoto } : {}) } : order))
    );

  const sendWhatsApp = (order) => {
    const message =
      `Vanakkam ${order.customer.name}, your order ${order.id} is ${order.status}. ` +
      `Bill amount: Rs. ${Number(order.billing?.grandTotal || 0).toFixed(2)}. ` +
      `Delivery date: ${order.customer.deliveryDate}. Thank you!`;
    const phone = order.customer.phone.replace(/\D/g, "");
    window.open(
      `https://wa.me/${phone}?text=${encodeURIComponent(message)}`,
      "_blank",
      "noopener,noreferrer"
    );
  };

  const counts = useMemo(
    () => ({
      total: orders.length,
      pending: orders.filter((o) => o.status === "Pending").length,
      confirmed: orders.filter((o) => o.status === "Confirmed").length,
      delivered: orders.filter((o) => o.status === "Delivered").length,
    }),
    [orders]
  );

  const deliveredOrders = orders.filter((order) => order.status === "Delivered");

const deleteDeliveredOrders = async () => {
  if (!deliveredOrders.length) return;

  const confirmed = window.confirm(
    `PDF-ல் சேமித்ததை உறுதி செய்த பிறகு ${deliveredOrders.length} Delivered orders-ஐ மட்டும் delete செய்யவா? இந்த செயலை மாற்ற முடியாது.`
  );

  if (!confirmed) return;

  try {
    await Promise.all(
      deliveredOrders.map((order) =>
        deleteDoc(doc(db, "orders", order.id))
      )
    );

    setOrders((current) =>
      current.filter((order) => order.status !== "Delivered")
    );

    setShowHistoryReport(false);
    alert("Delivered orders delete செய்யப்பட்டன.");
  } catch (error) {
    console.error("Cloud delete error:", error);
    alert("Cloud-ல் delete ஆகவில்லை. மீண்டும் முயற்சிக்கவும்.");
  }
};
  const visibleOrders = orders.filter((order) => {
    if (page === "history") return order.status === "Delivered";
    if (page === "active")
      return !["Delivered", "Cancelled"].includes(order.status);
    if (page === "cancelled") return order.status === "Cancelled";
    return true;
  });

  const pageTitle = {
    dashboard: "Dashboard",
    new: "Create New Order",
    active: "Active Orders",
    all: "All Orders",
    history: "Order History",
    cancelled: "Cancelled Orders",
  }[page];

  const navItems = [
    ["dashboard", "🏠", "Dashboard"],
    ["new", "＋", "New Order"],
    ["active", "📦", "Active Orders"],
    ["all", "🗂️", "All Orders"],
    ["history", "✓", "History"],
    ["cancelled", "✕", "Cancelled"],
  ];
if (authLoading) {
  return (
    <div style={{ minHeight: "100vh", display: "grid", placeItems: "center" }}>
      Loading...
    </div>
  );
}

if (!user) {
  return (
    <div style={{ minHeight: "100vh", display: "grid", placeItems: "center", padding: "20px", background: "#f5f6fa" }}>
      <form onSubmit={handleLogin} style={{ width: "100%", maxWidth: "380px", background: "#fff", padding: "28px", borderRadius: "16px", boxShadow: "0 8px 30px rgba(0,0,0,.08)" }}>
        <h2>Fathima Stores</h2>
        <p>Admin Login</p>

        <label style={{ display: "block", marginBottom: "12px" }}>
          Email
          <input
            type="email"
            required
            value={loginEmail}
            onChange={(e) => setLoginEmail(e.target.value)}
            style={{ display: "block", width: "100%", padding: "12px", marginTop: "6px", boxSizing: "border-box" }}
          />
        </label>

        <label style={{ display: "block", marginBottom: "12px" }}>
          Password
          <input
            type="password"
            required
            value={loginPassword}
            onChange={(e) => setLoginPassword(e.target.value)}
            style={{ display: "block", width: "100%", padding: "12px", marginTop: "6px", boxSizing: "border-box" }}
          />
        </label>

        {loginError && <p style={{ color: "red" }}>{loginError}</p>}

        <button type="submit" style={{ width: "100%", padding: "12px", cursor: "pointer" }}>
          Login
        </button>
      </form>
    </div>
  );
}
  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand-block">
          <img className="brand-logo" src="/fathima-stores-logo.png" alt="Fathima Stores logo" />
        </div>
        <nav className="side-nav" aria-label="Main navigation">
          {navItems.map(([key, icon, label]) => (
            <button
              type="button"
              key={key}
              className={`nav-button ${page === key ? "selected" : ""}`}
              onClick={() => setPage(key)}
            >
              <span className="nav-icon">{icon}</span>
              <span>{label}</span>
              {key === "active" && <span className="nav-count">{orders.filter(o => !["Delivered", "Cancelled"].includes(o.status)).length}</span>}
            </button>
          ))}
        </nav>
        <div className="sidebar-footer">Fathima Stores © 2026</div>
      </aside>

      <main className="main-content">
        <header className="topbar">
          <div>
            <p className="eyebrow">FATHIMA STORES / WORKSPACE</p>
            <h2>{pageTitle}</h2>
            <p className="welcome-line">Welcome back! Manage your store orders here.</p>
          </div>
          <span className="admin-chip">ADMIN</span>
        <button type="button" onClick={handleLogout}>Logout</button></header>

        <div className="mobile-nav">
          {navItems.slice(1, 5).map(([key, icon, label]) => (
            <button
              type="button"
              key={key}
              className={page === key ? "mobile-nav-button selected" : "mobile-nav-button"}
              onClick={() => setPage(key)}
            >
              <span>{icon}</span>{label}
            </button>
          ))}
        </div>

        {page === "dashboard" && (
          <section className="dashboard-view">
            <div className="stats-grid">
              <StatCard label="Total Orders" value={counts.total} icon="🧾" />
              <StatCard label="Pending" value={counts.pending} icon="⏳" />
              <StatCard label="Confirmed" value={counts.confirmed} icon="✓" />
              <StatCard label="Delivered" value={counts.delivered} icon="📦" />
            </div>
            <div className="welcome-card">
              <div>
                <span className="eyebrow">STORE OVERVIEW</span>
                <h3>Welcome to Fathima Stores 👋</h3>
                <p>Create new orders, track deliveries and keep customer updates in one place.</p>
                <button className="primary-button" type="button" onClick={() => setPage("new")}>＋ Create New Order</button>
              </div>
              <div className="welcome-art">🛍️</div>
            </div>
            <div className="section-heading">
              <div><h3>Recent Orders</h3><p>Your latest order activity</p></div>
              <button className="text-button" type="button" onClick={() => setPage("all")}>View all →</button>
            </div>
            {orders.length ? (
              <div className="order-grid">
                {[...orders].slice(-3).reverse().map((order) => (
                  <OrderCard key={order.id} order={order} money={money} changeStatus={changeStatus} sendWhatsApp={sendWhatsApp} onThankYou={() => setThankYouOrder(order)} />
                ))}
              </div>
            ) : <EmptyState title="No orders yet" message="Create your first order to see it here." />}
          </section>
        )}

        {page === "new" && (
          <form onSubmit={saveOrder} className="order-form">
            <section className="form-panel">
              <PanelTitle number="01" title="Customer Details" subtitle="Enter the customer and delivery information." />
              <div className="form-grid">
                <label>Salesman Name *<input required value={customer.salesman} onChange={(e) => updateCustomer("salesman", e.target.value)} placeholder="Enter salesman name" /></label>
                <label>Customer Name *<input required value={customer.name} onChange={(e) => updateCustomer("name", e.target.value)} placeholder="Enter customer name" /></label>
                <label>Contact Number *<input required type="tel" value={customer.phone} onChange={(e) => updateCustomer("phone", e.target.value)} placeholder="Enter mobile number" /></label>
                <label>Delivery Date *<input required type="date" value={customer.deliveryDate} onChange={(e) => updateCustomer("deliveryDate", e.target.value)} /></label>
                <label className="full-width">Customer Address *<textarea required value={customer.address} onChange={(e) => updateCustomer("address", e.target.value)} placeholder="Enter full address" rows="3" /></label>
              </div>
            </section>

            {products.map((product, index) => {
              const price = Number(product.price || 0);
              const discount = (price * Number(product.discount || 0)) / 100;
              return (
                <section className="form-panel" key={index}>
                  <div className="panel-title-row">
                    <PanelTitle number={`0${index + 2}`} title={`Product ${index + 1}`} subtitle="Add product details and clear photos." />
                    {products.length > 1 && <button type="button" className="remove-button" onClick={() => removeProduct(index)}>Remove product</button>}
                  </div>
                  <div className="form-grid">
                    <label>Brand Name *<input required value={product.brand} onChange={(e) => updateProduct(index, "brand", e.target.value)} placeholder="Brand name" /></label>
                    <label>Product Name *<input required value={product.name} onChange={(e) => updateProduct(index, "name", e.target.value)} placeholder="Product name" /></label>
                    <label>Sale Price (₹) *<input required type="number" min="0" step="0.01" value={product.price} onChange={(e) => updateProduct(index, "price", e.target.value)} placeholder="Enter price" /></label>
                    <label>Discount<select value={product.discount} onChange={(e) => updateProduct(index, "discount", e.target.value)}><option value="0">No Discount</option>{[5,10,15,20,25].map(n => <option value={n} key={n}>{n}%</option>)}</select></label>
                    <label className="full-width">
                      Product Photos (2 to 5 photos) *
                      <input
                        type="file"
                        accept="image/*"
                        multiple
                        capture="environment"
                        onChange={async (e) => {
                          const files = Array.from(e.target.files || []).slice(0, 5);
                          if (!files.length) return;

                          try {
                            const uploadedPhotos = await Promise.all(
                              files.map((photo) => uploadToCloudinary(photo))
                            );
                            updateProduct(index, "photos", uploadedPhotos);
                          } catch (error) {
                            console.error("Product photo upload error:", error);
                            alert("Photo upload ஆகவில்லை. மீண்டும் முயற்சிக்கவும்.");
                          } finally {
                            e.target.value = "";
                          }
                        }}
                      />
                      <small>
                        {product.photos.length} photo(s) selected. Choose 2 to 5 photos.
                      </small>
                    </label>
                  </div>
                  {product.photos.length > 0 && <div className="photo-grid">{product.photos.map((photo, photoIndex) => <img key={`${photo.name}-${photoIndex}`} src={getPhotoSrc(photo)} alt={`${product.name || "Product"} ${photoIndex + 1}`} />)}</div>}
                  <div className="price-summary">
                    <div><span>Original Price</span><strong>₹{money(price)}</strong></div>
                    <div><span>Discount ({product.discount || 0}%)</span><strong>− ₹{money(discount)}</strong></div>
                    <div className="summary-total"><span>Final Price</span><strong>₹{money(price - discount)}</strong></div>
                  </div>
                </section>
              );
            })}

            <button type="button" className="outline-button add-product" onClick={addProduct}>＋ Add Another Product</button>

            <section className="form-panel billing-panel">
              <PanelTitle number="PAY" title="Billing & Payment" subtitle="Review the bill and record the payment received." />
              <div className="bill-lines">
                <div><span>Subtotal</span><strong>₹{money(subtotal)}</strong></div>
                <div><span>Total Discount</span><strong>− ₹{money(totalDiscount)}</strong></div>
                <div className="grand-total"><span>Grand Total</span><strong>₹{money(grandTotal)}</strong></div>
              </div>
              <div className="form-grid payment-grid">
                <label>Payment Option<select value={paymentMethod} onChange={(e) => setPaymentMethod(e.target.value)}><option value="full">Full Payment</option><option value="advance">Advance + Balance on Delivery</option></select></label>
                {paymentMethod === "advance" && <label>Advance Amount (₹)<input type="number" min="0" max={grandTotal} step="0.01" value={advancePayment} onChange={(e) => setAdvancePayment(e.target.value)} placeholder="Enter advance amount" /></label>}
              </div>
              <div className="payment-result">
                <div><span>Paid Amount</span><strong>₹{money(paidAmount)}</strong></div>
                <div><span>Balance Amount</span><strong>₹{money(balanceAmount)}</strong></div>
                <div><span>Payment Status</span><strong className="payment-pill">{paymentStatus}</strong></div>
              </div>
            </section>
            <button type="submit" className="primary-button save-button">Save Order <span>→</span></button>
          </form>
        )}

        {(page === "active" || page === "all" || page === "history" || page === "cancelled") && (
          <section className="orders-view">
            <div className="section-heading">
              <div><h3>{pageTitle}</h3><p>{visibleOrders.length} order(s) found</p></div>
              {page === "history" ? (
                <div className="history-actions">
                  <button className="primary-button compact" type="button" disabled={!deliveredOrders.length} onClick={() => setShowHistoryReport(true)}>Download History PDF</button>
                  <button className="cancel-button" type="button" disabled={!deliveredOrders.length} onClick={deleteDeliveredOrders}>Delete Delivered</button>
                </div>
              ) : <button className="primary-button compact" type="button" onClick={() => setPage("new")}>＋ New Order</button>}
            </div>
            {visibleOrders.length ? (
              <div className="order-grid">
                {[...visibleOrders].reverse().map((order) => (
                  <OrderCard key={order.id} order={order} money={money} changeStatus={changeStatus} sendWhatsApp={sendWhatsApp} onThankYou={() => setThankYouOrder(order)} />
                ))}
              </div>
            ) : <EmptyState title="No orders in this section" message={page === "history" ? "Delivered orders will appear here." : "New orders will appear here after you save them."} />}
          </section>
        )}
      </main>
      {thankYouOrder && <ThankYouCard order={thankYouOrder} onClose={() => setThankYouOrder(null)} />}
      {showHistoryReport && <DeliveredHistoryReport orders={deliveredOrders} money={money} onClose={() => setShowHistoryReport(false)} />}
    </div>
  );
}

function StatCard({ label, value, icon }) {
  return <div className="stat-card"><span className="stat-icon">{icon}</span><div><p>{label}</p><strong>{value}</strong></div></div>;
}

function PanelTitle({ number, title, subtitle }) {
  return <div className="panel-title"><span>{number}</span><div><h3>{title}</h3><p>{subtitle}</p></div></div>;
}

function EmptyState({ title, message }) {
  return <div className="empty-state"><span>📦</span><h3>{title}</h3><p>{message}</p></div>;
}

function OrderCard({ order, money, changeStatus, sendWhatsApp, onThankYou }) {
  const statusClass = order.status.toLowerCase().replaceAll(" ", "-");
  const [deliveryPhoto, setDeliveryPhoto] = useState(null);
  const [showDeliveryPhoto, setShowDeliveryPhoto] = useState(false);
  const advanceStep = async () => {
    if (order.status === "Pending") changeStatus(order.id, "Confirmed");
    else if (order.status === "Confirmed") changeStatus(order.id, "Payment Completed");
    else if (order.status === "Payment Completed") changeStatus(order.id, "Out for Delivery");
    else if (order.status === "Out for Delivery" && deliveryPhoto) {
      try {
        const uploadedDeliveryPhoto = await uploadToCloudinary(deliveryPhoto);
        changeStatus(order.id, "Delivered", uploadedDeliveryPhoto);
        setDeliveryPhoto(null);
        setShowDeliveryPhoto(false);
      } catch (error) {
        console.error("Delivery photo upload error:", error);
        alert("Delivery photo upload ஆகவில்லை. மீண்டும் முயற்சிக்கவும்.");
      }
    }
  };
  const nextAction = {
    Pending: "Confirm Order",
    Confirmed: "Bill & Approve",
    "Payment Completed": "Out for Delivery",
    "Out for Delivery": "Complete Delivery",
  }[order.status];
  return (
    <article className="order-card">
      <div className="order-card-top">
        <div><span className="order-id">{order.id}</span><p className="order-date">Created {order.date}</p></div>
        <span className={`status-badge ${statusClass}`}>{order.status}</span>
      </div>
      <div className="customer-block">
        <div className="customer-avatar">{(order.customer.name || "C").charAt(0).toUpperCase()}</div>
        <div><h4>{order.customer.name}</h4><p>{order.customer.phone}</p></div>
      </div>
      <div className="order-products">
        {order.products.map((product, index) => (
          <div className="order-product" key={`${product.name}-${index}`}>
            <div className="order-product-photos">
              {(product.photos || []).slice(0, 3).map((photo, photoIndex) => <img key={`${product.name}-${photoIndex}`} src={getPhotoSrc(photo)} alt={product.name} />)}
            </div>
            <div className="order-product-info"><strong>{product.brand} · {product.name}</strong><span>₹{money(Number(product.price) * (1 - Number(product.discount || 0) / 100))}</span></div>
          </div>
        ))}
      </div>
      <div className="order-details">
        <div><span>Delivery Date</span><strong>{order.customer.deliveryDate}</strong></div>
        <div><span>Bill Amount</span><strong>₹{money(order.billing?.grandTotal)}</strong></div>
        <div><span>Payment</span><strong>{order.billing?.paymentStatus || "Pending"}</strong></div>
        <div><span>Balance</span><strong>₹{money(order.billing?.balanceAmount)}</strong></div>
      </div>
      <div className="order-card-actions">
        {nextAction && <div className="status-control">
          <span>{order.status === "Pending" ? "Order confirmation" : order.status === "Confirmed" ? "Billing approval" : order.status === "Payment Completed" ? "Delivery" : "Delivery proof"}</span>
          {order.status === "Out for Delivery" && (
            <div className="delivery-photo-step">
              <label className="secondary-button">{deliveryPhoto ? "Photo selected ✓" : "Take delivery photo"}
                <input type="file" accept="image/*" capture="environment" onChange={(e) => setDeliveryPhoto(e.target.files?.[0] || null)} />
              </label>
            </div>
          )}
          <button type="button" className="primary-button compact" disabled={order.status === "Out for Delivery" && !deliveryPhoto} onClick={advanceStep}>{nextAction}</button>
        </div>}
        {order.status === "Delivered" && <span className="final-status">✓ Delivery completed</span>}
        {order.status === "Cancelled" && <span className="final-status">Order cancelled</span>}
        <button type="button" className="whatsapp-button" onClick={() => sendWhatsApp(order)}>WhatsApp</button>
        <button type="button" className="thankyou-button" onClick={onThankYou}>Thank You Note</button>
        {order.status !== "Delivered" && order.status !== "Cancelled" && <button type="button" className="cancel-button" onClick={() => { if (window.confirm(`Cancel order ${order.id}?`)) changeStatus(order.id, "Cancelled"); }}>Cancel</button>}
      </div>
    </article>
  );
}


function DeliveredHistoryReport({ orders, money, onClose }) {
  const printReport = () => window.print();
  return (
    <div className="history-report-overlay">
      <div className="history-report-modal">
        <div className="history-report-toolbar no-print">
          <strong>Delivered Orders – PDF Report ({orders.length})</strong>
          <div><button type="button" onClick={printReport}>Print / Save PDF</button><button type="button" className="report-close" onClick={onClose}>Close</button></div>
        </div>
        <div className="history-report-print">
          <header className="history-report-heading">
            <img src="/fathima-stores-logo.png" alt="Fathima Stores" />
            <div><h1>Fathima Stores</h1><h2>Delivered Orders History</h2><p>Report date: {new Date().toLocaleDateString("en-IN")}</p></div>
          </header>
          <p className="history-report-count">Total delivered orders: <b>{orders.length}</b></p>
          {orders.map((order, index) => (
            <section className="history-report-order" key={order.id}>
              <div className="history-report-order-title"><b>{index + 1}. {order.id}</b><span>{order.date || ""}</span></div>
              <div className="history-report-grid">
                <p><b>Customer:</b> {order.customer?.name || "-"}</p><p><b>Phone:</b> {order.customer?.phone || "-"}</p>
                <p><b>Salesman:</b> {order.customer?.salesman || "-"}</p><p><b>Delivery date:</b> {order.customer?.deliveryDate || "-"}</p>
                <p className="report-full"><b>Address:</b> {order.customer?.address || "-"}</p>
              </div>
              <table className="history-report-table"><thead><tr><th>Product</th><th>Brand</th><th>Price</th><th>Discount</th></tr></thead>
                <tbody>{(order.products || []).map((product, i) => <tr key={i}><td>{product.name}</td><td>{product.brand}</td><td>₹{money(Number(product.price || 0))}</td><td>{product.discount || 0}%</td></tr>)}</tbody></table>
              <div className="history-report-total"><span>Bill: ₹{money(order.billing?.grandTotal)}</span><span>Paid: ₹{money(order.billing?.paidAmount)}</span><span>Balance: ₹{money(order.billing?.balanceAmount)}</span><span>Payment: {order.billing?.paymentStatus || "-"}</span></div>
            </section>
          ))}
        </div>
        <div className="history-report-toolbar no-print"><span>PDF சேமித்த பிறகு மட்டும் History பக்கத்தில் Delete Delivered அழுத்தவும்.</span><button type="button" onClick={printReport}>Print / Save PDF</button></div>
      </div>
    </div>
  );
}

function ThankYouCard({ order, onClose }) {
  const printCard = () => window.print();
  const deliveryPhoto = order.deliveryPhoto;

  return (
    <div className="thankyou-overlay">
      <div className="thankyou-modal">
        <div className="thankyou-toolbar no-print">
          <strong>Customer Thank You Card</strong>
          <button type="button" onClick={onClose}>Close ✕</button>
        </div>

        <div className="thankyou-card-print">
          <div className="thankyou-header">
            <img className="thankyou-logo" src="/fathima-stores-logo.png" alt="Fathima Stores logo" />
            <div className="thankyou-header-text">
              <h2>மனமார்ந்த நன்றி! ❤️</h2>
              <p className="thankyou-customer">அன்புள்ள {order.customer.name} அவர்களுக்கு,</p>
            </div>
          </div>
          <p className="thankyou-date">தேதி: {order.date || new Date().toLocaleDateString("en-IN")}</p>

          {deliveryPhoto ? (
            <div className="thankyou-delivery-photo-wrap">
              <img
                className="thankyou-product"
                src={getPhotoSrc(deliveryPhoto)}
                alt="Delivered product"
              />
            </div>
          ) : (
            <p className="thankyou-no-photo">Delivery photo இன்னும் சேர்க்கப்படவில்லை.</p>
          )}

          <p>எங்கள் கடையில் பொருட்களை வாங்கியதற்கு மிக்க நன்றி!</p>
          <p>உங்கள் அன்பும் ஆதரவும் எங்களுக்கு மிகுந்த மகிழ்ச்சியை அளிக்கிறது.</p>
          <p className="thankyou-again">மீண்டும் எங்கள் கடைக்கு வருகை தாருங்கள்!</p>
          <div className="thankyou-sign">
            அன்புடன்,<br />
            <b>Fathima Stores &amp; New Fathima Stores</b>
          </div>
        </div>

        <div className="thankyou-toolbar no-print">
          <span>Print தேர்வு செய்து Save as PDF செய்யலாம்.</span>
          <button type="button" className="primary-button" onClick={printCard}>
            Print / Save PDF
          </button>
        </div>
      </div>
    </div>
  );
}

export default App;
