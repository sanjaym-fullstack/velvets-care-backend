# Admin APIs — Role-Based Access Control

This document covers all Admin APIs, including the new **Role-Based Access Control (RBAC)** system. Share this with the frontend developer.

Base URL: `https://api.velvetscare.com/api/`

---

## 1. Authentication (Admin)

### 1.1 Send OTP
**`POST /admin/send-otp`**

Send OTP to admin email for login.

**Request**
```json
{
  "email": "admin@example.com"
}
```

**Response (200)**
```json
{
  "success": true,
  "message": "OTP sent successfully"
}
```

---

### 1.2 Verify OTP (Login)
**`POST /admin/verify-otp`**

Verifies OTP and returns access/refresh tokens **plus** the admin's role and permissions (`rules`).

**Request**
```json
{
  "email": "admin@example.com",
  "otp": "123456"
}
```

**Response (200)**
```json
{
  "success": true,
  "message": "OTP verified successfully",
  "data": {
    "access_token": "eyJhbG...",
    "refresh_token": "eyJhbG...",
    "admin": {
      "id": 1,
      "name": "Super Admin",
      "email": "admin@example.com",
      "role_id": 0,
      "rules": {
        "dashboard": "write",
        "roles": "write",
        "admins": "write",
        "products": "write",
        "categories": "write",
        "subcategories": "write",
        "brands": "write",
        "specializations": "write",
        "doctors": "write",
        "clinics": "write",
        "appointments": "write",
        "orders": "write",
        "users": "write",
        "payouts": "write",
        "refunds": "write",
        "notifications": "write",
        "banners": "write",
        "discounts": "write",
        "prescriptions": "write"
      }
    }
  }
}
```

> **Frontend:** Store `access_token` and send it in the `Authorization: Bearer <token>` header on all subsequent requests. Use `admin.role_id` and `admin.rules` to enable/disable UI features.

---

### 1.3 Verify Session
**`GET /admin/verify-session`**

Headers: `Authorization: Bearer <token>`

**Response (200)**
```json
{
  "success": true,
  "message": "Admins session verified successfully",
  "data": {
    "id": 1,
    "name": "Super Admin",
    "email": "admin@example.com"
  }
}
```

---

## 2. Role Management (Super Admin only)

Super Admin has `role_id = 0`. Only Super Admin can create, update, delete, or assign roles.

### 2.1 Get All Permissions (Feature List)
**`GET /admin/permissions`**

Returns the full list of features and allowed statuses. Call this **before** creating/editing a role so the frontend can render checkboxes.

Headers: `Authorization: Bearer <token>`

**Response (200)**
```json
{
  "success": true,
  "message": "Permissions fetched successfully",
  "data": {
    "allowed_statuses": ["read", "write", "restricted"],
    "permissions": [
      { "feature": "dashboard", "label": "Dashboard", "description": "View dashboard stats and graphs" },
      { "feature": "roles", "label": "Roles Management", "description": "Create, update, delete admin roles" },
      { "feature": "admins", "label": "Admins Management", "description": "Create admins and assign roles" },
      { "feature": "products", "label": "Products", "description": "Add, edit, delete, view products" },
      { "feature": "categories", "label": "Categories", "description": "Manage product categories" },
      { "feature": "subcategories", "label": "Sub Categories", "description": "Manage product sub-categories" },
      { "feature": "brands", "label": "Brands", "description": "Manage product brands" },
      { "feature": "specializations", "label": "Doctor Specializations", "description": "Manage doctor specializations" },
      { "feature": "doctors", "label": "Doctors", "description": "Manage doctor profiles and details" },
      { "feature": "clinics", "label": "Clinics", "description": "Manage clinic details" },
      { "feature": "appointments", "label": "Appointments", "description": "Manage appointment booking and status" },
      { "feature": "orders", "label": "Orders", "description": "Manage product orders" },
      { "feature": "users", "label": "Users", "description": "Manage user accounts" },
      { "feature": "payouts", "label": "Payouts", "description": "Manage doctor payouts" },
      { "feature": "refunds", "label": "Refunds", "description": "Manage appointment refunds" },
      { "feature": "notifications", "label": "Notifications", "description": "Send push notifications" },
      { "feature": "banners", "label": "Banners", "description": "Manage app banners" },
      { "feature": "discounts", "label": "Discounts", "description": "Manage discount coupons" },
      { "feature": "prescriptions", "label": "Prescriptions", "description": "Manage medical prescriptions" }
    ]
  }
}
```

**Permission values:**
| Value | Meaning |
|-------|---------|
| `write` | Full access (add + edit + delete + view) |
| `read` | View only (list + details) |
| `restricted` | No access |
| *(key omitted)* | Treated as restricted |

---

### 2.2 Get All Roles
**`GET /admin/roles`**

Headers: `Authorization: Bearer <token>`

**Response (200)**
```json
{
  "success": true,
  "message": "Roles fetched successfully",
  "data": [
    {
      "id": 1,
      "name": "Super Admin",
      "role_id": 0,
      "permissions": {
        "dashboard": "write",
        "products": "write",
        ...
      }
    },
    {
      "id": 2,
      "name": "Manager",
      "role_id": 1,
      "permissions": {
        "dashboard": "read",
        "products": "write",
        "orders": "write",
        "clinics": "restricted"
      }
    }
  ]
}
```

---

### 2.3 Create a Role
**`POST /admin/roles`**

Headers: `Authorization: Bearer <token>` (must be Super Admin)

**Request**
```json
{
  "name": "Sales Executive",
  "role_id": 1,
  "permissions": {
    "dashboard": "read",
    "products": "read",
    "orders": "write",
    "users": "read",
    "doctors": "read",
    "appointments": "read",
    "clinics": "restricted",
    "payouts": "restricted",
    "admins": "restricted",
    "roles": "restricted"
  }
}
```

**Response (201)**
```json
{
  "success": true,
  "message": "Role created successfully",
  "data": {
    "id": 2,
    "name": "Sales Executive",
    "role_id": 1,
    "permissions": {
      "dashboard": "read",
      "products": "read",
      "orders": "write",
      ...
    }
  }
}
```

---

### 2.4 Update a Role
**`PUT /admin/roles/{role_id}`**

Headers: `Authorization: Bearer <token>` (must be Super Admin)

**Request**
```json
{
  "name": "Senior Sales Executive",
  "permissions": {
    "products": "write",
    "orders": "write"
  }
}
```

**Response (200)**
```json
{
  "success": true,
  "message": "Role updated successfully",
  "data": {
    "id": 2,
    "name": "Senior Sales Executive",
    "role_id": 1,
    "permissions": {
      "dashboard": "read",
      "products": "write",
      "orders": "write",
      ...
    }
  }
}
```

> **Note:** Super Admin role (`role_id = 0`) name cannot be changed.

---

### 2.5 Delete a Role
**`DELETE /admin/roles/{role_id}`**

Headers: `Authorization: Bearer <token>` (must be Super Admin)

**Response (200)**
```json
{
  "success": true,
  "message": "Role deleted successfully"
}
```

> Super Admin role (`role_id = 0`) cannot be deleted. A role assigned to one or more admins cannot be deleted.

---

### 2.6 Assign Role to an Admin
**`POST /admin/admins/{admin_id}/role`**

Headers: `Authorization: Bearer <token>` (must be Super Admin)

**Request**
```json
{
  "role_id": 1
}
```

**Response (200)**
```json
{
  "success": true,
  "message": "Role assigned to admin successfully",
  "data": {
    "admin_id": 5,
    "name": "Manoj",
    "email": "manoj@example.com",
    "role_id": 1
  }
}
```

> After assignment, the admin's next login response will include their `role_id` and `rules`.

---

## 3. Admin CRUD

### 3.1 Create Admin
**`POST /admin/create`**

Headers: `Authorization: Bearer <token>` (Super Admin)

**Request**
```json
{
  "name": "Manoj",
  "email": "manoj@example.com",
  "role_id": 1
}
```

**Response (200)**
```json
{
  "success": true,
  "message": "Admin created successfully",
  "data": {
    "id": 5,
    "name": "Manoj",
    "email": "manoj@example.com",
    "role_id": 1
  }
}
```

> `role_id` is optional. If omitted, the admin has no role assigned (restricted access until assigned).

---

### 3.2 List Admins
**`GET /admin/list`**

Headers: `Authorization: Bearer <token>`

**Response (200)**
```json
{
  "success": true,
  "message": "Admins fetched successfully",
  "data": [
    { "id": 1, "name": "Super Admin", "email": "admin@example.com" },
    { "id": 5, "name": "Manoj", "email": "manoj@example.com" }
  ]
}
```

---

### 3.3 Send Notification (Admin)
**`POST /admin/notification/send`**

Headers: `Authorization: Bearer <token>`

**Request**
```json
{
  "title": "New Update",
  "body": "Check out the latest features",
  "send_to_all": true
}
```

Or target specific users/doctors:
```json
{
  "title": "Hello",
  "body": "Message",
  "user_ids": [1, 2, 3],
  "doctor_ids": [10],
  "send_to_all": false
}
```

**Response (200)**
```json
{
  "success": true,
  "message": "Notification sent successfully"
}
```

---

## 4. How to Implement Permissions in Frontend

### Step 1: On Login
After `POST /admin/verify-otp`, save:
```js
const { access_token, refresh_token, admin } = response.data;
localStorage.setItem('token', access_token);
localStorage.setItem('admin', JSON.stringify(admin));
```

### Step 2: Check Access Before Rendering a Feature
```js
const admin = JSON.parse(localStorage.getItem('admin'));
const rules = admin?.rules || {};
const roleId = admin?.role_id;

// Super Admin has access to everything
const isSuperAdmin = roleId === 0;

// Check specific feature
const canWriteProducts = isSuperAdmin || rules.products === 'write';
const canViewDoctors = isSuperAdmin || ['read', 'write'].includes(rules.doctors);

// Example usage in UI
{canWriteProducts && <AddProductButton />}
{canViewDoctors && <DoctorList />}
```

### Step 3: Protect Routes
Wrap page-level routes:
```js
const RequiredPermission = ({ feature, requiredLevel = 'read', children }) => {
  const admin = JSON.parse(localStorage.getItem('admin'));
  const rules = admin?.rules || {};
  const isSuperAdmin = admin?.role_id === 0;
  const userLevel = rules[feature] || 'restricted';
  const levels = { restricted: 0, read: 1, write: 2 };
  const hasAccess = isSuperAdmin || levels[userLevel] >= levels[requiredLevel];

  if (!hasAccess) return <NoAccess />;
  return children;
};

// Usage
<RequiredPermission feature="products" requiredLevel="write">
  <ProductManagementPage />
</RequiredPermission>
```

### Step 4: API Call Header
```js
const token = localStorage.getItem('token');
fetch('/api/admin/products', {
  headers: { Authorization: `Bearer ${token}` }
});
```

---

## 5. Complete Route Summary

### Auth
| Method | Path | Access |
|--------|------|--------|
| POST | `/admin/send-otp` | Public |
| POST | `/admin/verify-otp` | Public |
| GET | `/admin/verify-session` | Authenticated |

### Roles (Super Admin only)
| Method | Path | Access |
|--------|------|--------|
| GET | `/admin/permissions` | Authenticated |
| GET | `/admin/roles` | Super Admin |
| POST | `/admin/roles` | Super Admin |
| PUT | `/admin/roles/{role_id}` | Super Admin |
| DELETE | `/admin/roles/{role_id}` | Super Admin |
| POST | `/admin/admins/{admin_id}/role` | Super Admin |

### Admin Management
| Method | Path | Access |
|--------|------|--------|
| POST | `/admin/create` | Super Admin |
| GET | `/admin/list` | Authenticated |
| POST | `/admin/notification/send` | Authenticated |

---

## 6. Error Responses

All errors return HTTP 200 with a `success: false` body:

```json
{
  "success": false,
  "message": "Only Super Admin can perform this action"
}
```

Common messages:
- `Session expired` — token missing or invalid
- `Only Super Admin can perform this action` — caller is not role_id 0
- `Role not found` — role_id doesn't exist
- `Admin not found` — admin_id doesn't exist
- `Role is assigned to one or more admins; remove assignments first` — delete blocked
- `Super Admin role cannot be deleted` — protected role

---

## 7. Database Setup (Backend)

Run these once on the server:

```bash
npx sequelize-cli db:migrate          # creates roles table + adds role_id to admins
npx sequelize-cli db:seed:all --seed 20261203000003-seed-super-admin-role.js  # seeds Super Admin role_id=0
```

The Super Admin role is created automatically with all features set to `write`. All other admins must be assigned a role via `POST /admin/admins/{admin_id}/role`.
