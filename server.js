const express = require('express');
const mongoose = require('mongoose');
const bcrypt = require('bcrypt');
const bodyParser = require('body-parser');
const cors = require('cors');
const path = require('path');
const session = require('express-session');

const app = express();

app.use(cors());
app.use(bodyParser.json());
app.use(session({
  secret: 'tiffin-services-secret-key',
  resave: false,
  saveUninitialized: false,
  cookie: { maxAge: 24 * 60 * 60 * 1000 } // 24 hours
}));

// ===== MongoDB Connection =====
const mongoURL = 'mongodb+srv://kanadegaurav81_db_user:gaurav123@cluster0.ndcusbr.mongodb.net/TiffinDB?retryWrites=true&w=majority&appName=Cluster0';
mongoose.connect(mongoURL, {
  useNewUrlParser: true,
  useUnifiedTopology: true,
})
.then(() => console.log('MongoDB connected successfully'))
.catch(err => console.error('MongoDB connection error:', err));

// ===== User Schema =====
const userSchema = new mongoose.Schema({
  name: { type: String, required: true },
  email: { type: String, required: true, unique: true },
  password: { type: String, required: true },
  phone: { type: String },
  address: { type: String },
  createdAt: { type: Date, default: Date.now }
});
const User = mongoose.model('User', userSchema, 'Users');

// ===== Order Schema =====
const orderSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  items: [{ 
    name: { type: String, required: true },
    price: { type: Number, required: true },
    quantity: { type: Number, required: true, default: 1 }
  }],
  totalAmount: { type: Number, required: true },
  status: { type: String, enum: ['pending', 'confirmed', 'delivered', 'cancelled'], default: 'pending' },
  deliveryAddress: { type: String, required: true },
  orderDate: { type: Date, default: Date.now }
});
const Order = mongoose.model('Order', orderSchema, 'Orders');

// ===== Cart Schema =====
const cartSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  items: [{ 
    name: { type: String, required: true },
    price: { type: Number, required: true },
    quantity: { type: Number, required: true, default: 1 }
  }],
  createdAt: { type: Date, default: Date.now }
});
const Cart = mongoose.model('Cart', cartSchema, 'Carts');

// ===== Start Server =====
const PORT = process.env.PORT || 5500;
const server = app.listen(PORT, () => console.log(`Server running on port ${PORT}`));

// Initialize Socket.IO
const io = require('socket.io')(server);

// Socket.IO Connection
io.on('connection', (socket) => {
  console.log('New client connected');
  
  socket.on('disconnect', () => {
    console.log('Client disconnected');
  });
});

// Function to emit user updates
function emitUserUpdate() {
  io.emit('userUpdate', { updated: true });
}

// ===== Register Endpoint =====
app.post('/register', async (req, res) => {
  console.log('Register request received:', req.body);
  const { name, email, password, phone, address } = req.body;
  if (!name || !email || !password) {
    console.log('Missing required fields');
    return res.status(400).json({ error: 'Name, email and password required' });
  }
  try {
    const existing = await User.findOne({ email });
    if (existing) {
      console.log('Email already exists:', email);
      return res.status(400).json({ error: 'Email already registered' });
    }
    const hashed = await bcrypt.hash(password, 10);
    const user = new User({ name, email, password: hashed, phone, address });
    await user.save();
    console.log('User saved successfully:', email);
    
    // Emit update event
    emitUserUpdate();
    
    res.json({ message: 'Registration successful' });
  } catch (err) {
    console.error('Registration error:', err);
    res.status(500).json({ error: 'Registration failed' });
  }
});

// ===== Login Endpoint =====
app.post('/login', async (req, res) => {
  const { email, password } = req.body;
  if (!email || !password) return res.status(400).json({ error: 'Email and password required' });
  try {
    const user = await User.findOne({ email });
    if (!user) return res.status(400).json({ error: 'Invalid credentials' });
    const match = await bcrypt.compare(password, user.password);
    if (!match) return res.status(400).json({ error: 'Invalid credentials' });
    
    // Save user info in session
    req.session.userId = user._id;
    req.session.email = user.email;
    req.session.isLoggedIn = true;
    
    res.json({ 
      message: 'Login successful',
      user: {
        id: user._id,
        name: user.name,
        email: user.email
      }
    });
  } catch (err) {
    res.status(500).json({ error: 'Login failed' });
  }
});

// ===== Logout Endpoint =====
app.post('/logout', (req, res) => {
  req.session.destroy();
  res.json({ message: 'Logout successful' });
});

// ===== Check Auth Status =====
app.get('/auth/status', (req, res) => {
  if (req.session.isLoggedIn) {
    res.json({ 
      isLoggedIn: true, 
      user: {
        id: req.session.userId,
        email: req.session.email
      }
    });
  } else {
    res.json({ isLoggedIn: false });
  }
});

// ===== Admin Login Endpoint =====
app.post('/admin/login', async (req, res) => {
  const { email, password } = req.body;
  
  // Admin credentials (you can change these)
  const ADMIN_EMAIL = 'admin@tiffin.com';
  const ADMIN_PASSWORD = 'admin123';
  
  if (email === ADMIN_EMAIL && password === ADMIN_PASSWORD) {
    req.session.isAdmin = true;
    res.json({ message: 'Admin login successful', isAdmin: true });
  } else {
    res.status(400).json({ error: 'Invalid admin credentials' });
  }
});

// ===== Admin Middleware =====
const isAdmin = (req, res, next) => {
  if (req.session.isAdmin) {
    next();
  } else {
    res.status(403).json({ error: 'Unauthorized: Admin access required' });
  }
};

// ===== Get All Users Endpoint (Admin Only) =====
app.get('/admin/users', isAdmin, async (req, res) => {
  try {
    const users = await User.find({}, { password: 0 }); // Exclude password field
    res.json({ users, total: users.length });
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch users' });
  }
});

// ===== Admin CRUD Operations =====
// Create User (Admin)
app.post('/admin/users', isAdmin, async (req, res) => {
  const { name, email, password, phone, address } = req.body;
  if (!name || !email || !password) {
    return res.status(400).json({ error: 'Name, email and password required' });
  }
  try {
    const existing = await User.findOne({ email });
    if (existing) {
      return res.status(400).json({ error: 'Email already registered' });
    }
    const hashed = await bcrypt.hash(password, 10);
    const user = new User({ name, email, password: hashed, phone, address });
    await user.save();
    
    // Emit update event
    emitUserUpdate();
    
    res.json({ message: 'User created successfully', user: { ...user._doc, password: undefined } });
  } catch (err) {
    res.status(500).json({ error: 'Failed to create user' });
  }
});

// Update User (Admin)
app.put('/admin/users/:id', isAdmin, async (req, res) => {
  const { id } = req.params;
  const { name, email, phone, address } = req.body;
  try {
    const user = await User.findById(id);
    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }
    
    if (name) user.name = name;
    if (email) user.email = email;
    if (phone) user.phone = phone;
    if (address) user.address = address;
    
    await user.save();
    
    // Emit update event
    emitUserUpdate();
    
    res.json({ message: 'User updated successfully', user: { ...user._doc, password: undefined } });
  } catch (err) {
    res.status(500).json({ error: 'Failed to update user' });
  }
});

// Delete User (Admin)
app.delete('/admin/users/:id', isAdmin, async (req, res) => {
  const { id } = req.params;
  try {
    const result = await User.findByIdAndDelete(id);
    if (!result) {
      return res.status(404).json({ error: 'User not found' });
    }
    
    // Emit update event
    emitUserUpdate();
    
    res.json({ message: 'User deleted successfully' });
  } catch (err) {
    res.status(500).json({ error: 'Failed to delete user' });
  }
});

// ===== Get All Orders (Admin) =====
app.get('/admin/orders', isAdmin, async (req, res) => {
  try {
    const orders = await Order.find().populate('userId', 'name email');
    res.json({ orders, total: orders.length });
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch orders' });
  }
});

// ===== Update Order Status (Admin) =====
app.put('/admin/orders/:id', isAdmin, async (req, res) => {
  const { id } = req.params;
  const { status } = req.body;
  try {
    const order = await Order.findById(id);
    if (!order) {
      return res.status(404).json({ error: 'Order not found' });
    }
    
    order.status = status;
    await order.save();
    res.json({ message: 'Order updated successfully', order });
  } catch (err) {
    res.status(500).json({ error: 'Failed to update order' });
  }
});

// ===== User Cart Operations =====
// Get User Cart
app.get('/cart', async (req, res) => {
  if (!req.session.userId) {
    return res.status(401).json({ error: 'Please login to view cart' });
  }
  
  try {
    let cart = await Cart.findOne({ userId: req.session.userId });
    if (!cart) {
      cart = { items: [], userId: req.session.userId };
    }
    res.json({ cart });
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch cart' });
  }
});

// Add to Cart
app.post('/cart', async (req, res) => {
  if (!req.session.userId) {
    return res.status(401).json({ error: 'Please login to add items to cart' });
  }
  
  const { item } = req.body;
  if (!item || !item.name || !item.price) {
    return res.status(400).json({ error: 'Invalid item data' });
  }
  
  try {
    let cart = await Cart.findOne({ userId: req.session.userId });
    if (!cart) {
      cart = new Cart({ userId: req.session.userId, items: [item] });
    } else {
      // Check if item already exists
      const existingItemIndex = cart.items.findIndex(i => i.name === item.name);
      if (existingItemIndex > -1) {
        cart.items[existingItemIndex].quantity += item.quantity || 1;
      } else {
        cart.items.push(item);
      }
    }
    
    await cart.save();
    res.json({ message: 'Item added to cart', cart });
  } catch (err) {
    res.status(500).json({ error: 'Failed to add item to cart' });
  }
});

// Remove from Cart
app.delete('/cart/:itemId', async (req, res) => {
  if (!req.session.userId) {
    return res.status(401).json({ error: 'Please login to remove items from cart' });
  }
  
  const { itemId } = req.params;
  
  try {
    const cart = await Cart.findOne({ userId: req.session.userId });
    if (!cart) {
      return res.status(404).json({ error: 'Cart not found' });
    }
    
    cart.items = cart.items.filter(item => item._id.toString() !== itemId);
    await cart.save();
    res.json({ message: 'Item removed from cart', cart });
  } catch (err) {
    res.status(500).json({ error: 'Failed to remove item from cart' });
  }
});

// ===== User Order Operations =====
// Place Order
app.post('/orders', async (req, res) => {
  if (!req.session.userId) {
    return res.status(401).json({ error: 'Please login to place an order' });
  }
  
  const { items, totalAmount, deliveryAddress } = req.body;
  if (!items || !items.length || !totalAmount || !deliveryAddress) {
    return res.status(400).json({ error: 'Invalid order data' });
  }
  
  try {
    const order = new Order({
      userId: req.session.userId,
      items,
      totalAmount,
      deliveryAddress,
      status: 'pending'
    });
    
    await order.save();
    
    // Clear cart after order is placed
    await Cart.findOneAndDelete({ userId: req.session.userId });
    
    res.json({ message: 'Order placed successfully', order });
  } catch (err) {
    res.status(500).json({ error: 'Failed to place order' });
  }
});

// Get User Orders
app.get('/orders', async (req, res) => {
  if (!req.session.userId) {
    return res.status(401).json({ error: 'Please login to view orders' });
  }
  
  try {
    const orders = await Order.find({ userId: req.session.userId }).sort({ orderDate: -1 });
    res.json({ orders });
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch orders' });
  }
});

// ===== Static Files (after API routes) =====
app.use(express.static(path.join(__dirname)));

