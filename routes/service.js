const express = require("express");
const multer = require("multer");
const path = require("path");
const fs = require("fs");
const { authenticateToken, isAdmin } = require("../middleware/auth");

const router = express.Router();
const Service = require("../models/Services");
const Booking = require("../models/Booking"); // You'll need to create this model

// Configure multer for image uploads (same as before)
const storage = multer.diskStorage({
  destination: function (req, file, cb) {
    const uploadPath = "uploads/services/";
    if (!fs.existsSync(uploadPath)) {
      fs.mkdirSync(uploadPath, { recursive: true });
    }
    cb(null, uploadPath);
  },
  filename: function (req, file, cb) {
    const uniqueSuffix = Date.now() + "-" + Math.round(Math.random() * 1e9);
    cb(
      null,
      file.fieldname + "-" + uniqueSuffix + path.extname(file.originalname)
    );
  },
});

const fileFilter = (req, file, cb) => {
  if (file.mimetype.startsWith("image/")) {
    cb(null, true);
  } else {
    cb(new Error("Only image files are allowed!"), false);
  }
};

const upload = multer({
  storage: storage,
  fileFilter: fileFilter,
  limits: {
    fileSize: 5 * 1024 * 1024, // 5MB limit
  },
});

// PUBLIC ROUTES (for users to view services and book slots)

// Get all active services (public route for users)
router.get("/", async (req, res) => {
  try {
    const { page = 1, limit = 10, search = "" } = req.query;

    const query = {
      isActive: true,
      ...(search && {
        $or: [
          { name: { $regex: search, $options: "i" } },
          { description: { $regex: search, $options: "i" } },
        ],
      }),
    };

    const services = await Service.find(query)
      .populate("createdBy", "name email")
      .limit(limit * 1)
      .skip((page - 1) * limit)
      .sort({ createdAt: -1 });

    const total = await Service.countDocuments(query);

    res.json({
      services,
      totalPages: Math.ceil(total / limit),
      currentPage: page,
      totalServices: total,
    });
  } catch (error) {
    console.error("Error deleting service:", error);
    if (error.name === "CastError") {
      return res.status(400).json({ message: "Invalid service ID" });
    }
    res.status(500).json({ message: "Internal server error" });
  }
});

// Error handling middleware for multer
router.use((error, req, res, next) => {
  if (error instanceof multer.MulterError) {
    if (error.code === "LIMIT_FILE_SIZE") {
      return res
        .status(400)
        .json({ message: "File too large. Maximum size is 5MB." });
    }
    if (error.code === "LIMIT_FILE_COUNT") {
      return res
        .status(400)
        .json({ message: "Too many files. Maximum is 5 images." });
    }
  }
  if (error.message === "Only image files are allowed!") {
    return res.status(400).json({ message: "Only image files are allowed!" });
  }
  next(error);
});

module.exports = router;
// Error fetching services:", error);
//     res.status(500).json({ message: "Internal server error" });
//   }
// });

// Get a specific service by ID (public route)
router.get("/:id", async (req, res) => {
  try {
    const service = await Service.findOne({
      _id: req.params.id,
      isActive: true,
    }).populate("createdBy", "name email");

    if (!service) {
      return res.status(404).json({ message: "Service not found" });
    }
    res.json(service);
  } catch (error) {
    console.error("Error fetching service:", error);
    if (error.name === "CastError") {
      return res.status(400).json({ message: "Invalid service ID" });
    }
    res.status(500).json({ message: "Internal server error" });
  }
});

// Get available slots for a service (public route)
router.get("/:id/slots", async (req, res) => {
  try {
    const { startDate, endDate } = req.query;
    
    if (!startDate || !endDate) {
      return res.status(400).json({ 
        message: "startDate and endDate are required" 
      });
    }

    const service = await Service.findOne({
      _id: req.params.id,
      isActive: true,
    });

    if (!service) {
      return res.status(404).json({ message: "Service not found" });
    }

    // Validate date range
    const start = new Date(startDate);
    const end = new Date(endDate);
    const now = new Date();
    const maxAdvanceDate = new Date();
    maxAdvanceDate.setDate(now.getDate() + service.advanceBookingDays);

    if (start < now) {
      return res.status(400).json({ 
        message: "Cannot book slots in the past" 
      });
    }

    if (end > maxAdvanceDate) {
      return res.status(400).json({ 
        message: `Cannot book more than ${service.advanceBookingDays} days in advance` 
      });
    }

    const availableSlots = service.getAvailableSlots(start, end);
    
    // Group slots by date for easier frontend handling
    const slotsByDate = {};
    availableSlots.forEach(slot => {
      const dateKey = slot.date.toISOString().split('T')[0];
      if (!slotsByDate[dateKey]) {
        slotsByDate[dateKey] = [];
      }
      slotsByDate[dateKey].push({
        startTime: slot.startTime,
        endTime: slot.endTime,
        available: slot.available,
        _id: slot._id
      });
    });

    res.json({
      service: {
        name: service.name,
        duration: service.duration,
        price: service.price
      },
      slots: slotsByDate
    });
  } catch (error) {
    console.error("Error fetching available slots:", error);
    res.status(500).json({ message: "Internal server error" });
  }
});

// Book a slot (requires user authentication)
router.post("/:id/book", authenticateToken, async (req, res) => {
  try {
    const { date, startTime, notes } = req.body;

    if (!date || !startTime) {
      return res.status(400).json({
        message: "Date and start time are required",
      });
    }

    const service = await Service.findOne({
      _id: req.params.id,
      isActive: true,
    });

    if (!service) {
      return res.status(404).json({ message: "Service not found" });
    }

    // Validate booking time constraints
    const bookingDate = new Date(date);
    const now = new Date();
    const minimumBookingTime = new Date();
    minimumBookingTime.setHours(now.getHours() + service.minimumNoticeHours);

    const [hours, minutes] = startTime.split(":").map(Number);
    const bookingDateTime = new Date(bookingDate);
    bookingDateTime.setHours(hours, minutes, 0, 0);

    if (bookingDateTime < minimumBookingTime) {
      return res.status(400).json({
        message: `Minimum ${service.minimumNoticeHours} hours notice required for booking`,
      });
    }

    // Check if slot is already booked or pending
    const dateStr = bookingDate.toISOString().split("T")[0];
    const existingSlot = service.timeSlots.find(
      (slot) =>
        slot.date.toISOString().split("T")[0] === dateStr &&
        slot.startTime === startTime
    );

    if (existingSlot && (existingSlot.isBooked || existingSlot.isPending)) {
      return res.status(400).json({
        message: "This slot is already booked or has a pending request",
      });
    }

    // Create booking record with PENDING status
    const booking = new Booking({
      service: service._id,
      user: req.user._id,
      date: bookingDate,
      startTime,
      endTime: service.calculateEndTime(startTime),
      status: "pending", // Changed from 'confirmed' to 'pending'
      totalAmount: service.price,
      notes: notes || "",
    });

    await booking.save();

    // Mark slot as PENDING (not booked yet)
    await service.markSlotPending(date, startTime, req.user._id, booking._id);

    res.status(201).json({
      message:
        "Booking request submitted successfully. Waiting for admin approval.",
      booking: {
        _id: booking._id,
        service: service.name,
        date: booking.date,
        startTime: booking.startTime,
        endTime: booking.endTime,
        totalAmount: booking.totalAmount,
        status: booking.status,
      },
    });
  } catch (error) {
    console.error("Error creating booking request:", error);
    res.status(500).json({ message: "Internal server error" });
  }
});

// Cancel a booking (requires user authentication)
router.delete("/:id/book/:bookingId", authenticateToken, async (req, res) => {
  try {
    const booking = await Booking.findOne({
      _id: req.params.bookingId,
      user: req.user._id,
      service: req.params.id
    });

    if (!booking) {
      return res.status(404).json({ message: "Booking not found" });
    }

    if (booking.status === 'cancelled') {
      return res.status(400).json({ message: "Booking is already cancelled" });
    }

    // Check if cancellation is allowed (e.g., minimum notice period)
    const bookingDateTime = new Date(booking.date);
    const [hours, minutes] = booking.startTime.split(':').map(Number);
    bookingDateTime.setHours(hours, minutes, 0, 0);
    
    const now = new Date();
    const minimumCancellationTime = new Date();
    minimumCancellationTime.setHours(now.getHours() + 2); // 2 hours minimum notice
    
    if (bookingDateTime < minimumCancellationTime) {
      return res.status(400).json({ 
        message: "Cannot cancel booking less than 2 hours before the appointment" 
      });
    }

    const service = await Service.findById(req.params.id);
    
    // Cancel the slot in the service
    await service.cancelSlot(booking.date, booking.startTime, req.user._id);

    // Update booking status
    booking.status = 'cancelled';
    booking.cancelledAt = new Date();
    await booking.save();

    res.json({
      message: "Booking cancelled successfully",
      booking: {
        _id: booking._id,
        status: booking.status,
        cancelledAt: booking.cancelledAt
      }
    });
  } catch (error) {
    console.error("Error cancelling booking:", error);
    res.status(500).json({ message: "Internal server error" });
  }
});

// Get user's bookings
router.get("/user/bookings", authenticateToken, async (req, res) => {
  try {
    const { page = 1, limit = 10, status = 'all' } = req.query;

    const query = {
      user: req.user._id,
      ...(status !== 'all' && { status })
    };

    const bookings = await Booking.find(query)
      .populate('service', 'name price duration images')
      .limit(limit * 1)
      .skip((page - 1) * limit)
      .sort({ date: -1, startTime: -1 });

    const total = await Booking.countDocuments(query);

    res.json({
      bookings,
      totalPages: Math.ceil(total / limit),
      currentPage: page,
      totalBookings: total,
    });
  } catch (error) {
    console.error("Error fetching user bookings:", error);
    res.status(500).json({ message: "Internal server error" });
  }
});

// ADMIN ROUTES (require authentication and admin privileges)
router.use("/admin", authenticateToken, isAdmin);

// Get all services for admin (including inactive ones)
router.get("/admin/all", async (req, res) => {
  try {
    const { page = 1, limit = 10, search = "", status = "all" } = req.query;

    const query = {
      ...(search && {
        $or: [
          { name: { $regex: search, $options: "i" } },
          { description: { $regex: search, $options: "i" } },
        ],
      }),
      ...(status !== "all" && { isActive: status === "active" }),
    };

    const services = await Service.find(query)
      .populate("createdBy", "name email")
      .limit(limit * 1)
      .skip((page - 1) * limit)
      .sort({ createdAt: -1 });

    const total = await Service.countDocuments(query);

    res.json({
      services,
      totalPages: Math.ceil(total / limit),
      currentPage: page,
      totalServices: total,
    });
  } catch (error) {
    console.error("Error fetching services:", error);
    res.status(500).json({ message: "Internal server error" });
  }
});

// Create a new service (Admin only)
router.post("/admin/create", upload.array("images", 5), async (req, res) => {
  try {
    const { 
      name, 
      description, 
      price, 
      duration, 
      maxSlotsPerDay,
      weeklyAvailability,
      advanceBookingDays,
      minimumNoticeHours 
    } = req.body;

    // Validation
    if (!name || !description || !price || !duration || !maxSlotsPerDay) {
      return res.status(400).json({
        message: "All required fields must be provided: name, description, price, duration, maxSlotsPerDay",
      });
    }

    // Parse and validate weekly availability
    let parsedAvailability = [];
    if (weeklyAvailability) {
      try {
        parsedAvailability = JSON.parse(weeklyAvailability);
      } catch (e) {
        return res.status(400).json({
          message: "Invalid weekly availability format"
        });
      }
    }

    // Process uploaded images
    const imageUrls = req.files
      ? req.files.map((file) => `/uploads/services/${file.filename}`)
      : [];

    const newService = new Service({
      name: name.trim(),
      description: description.trim(),
      price: parseFloat(price),
      duration: parseInt(duration),
      maxSlotsPerDay: parseInt(maxSlotsPerDay),
      weeklyAvailability: parsedAvailability,
      advanceBookingDays: parseInt(advanceBookingDays) || 30,
      minimumNoticeHours: parseInt(minimumNoticeHours) || 2,
      images: imageUrls,
      createdBy: req.user._id,
    });

    await newService.save();
    await newService.populate("createdBy", "name email");

    res.status(201).json({
      message: "Service created successfully",
      service: newService,
    });
  } catch (error) {
    console.error("Error creating service:", error);
    res.status(500).json({ message: "Internal server error" });
  }
});

// Set service availability (Admin only)
router.put("/admin/:id/availability", async (req, res) => {
  try {
    const { weeklyAvailability } = req.body;

    const service = await Service.findById(req.params.id);
    if (!service) {
      return res.status(404).json({ message: "Service not found" });
    }

    service.weeklyAvailability = weeklyAvailability;
    await service.save();

    res.json({
      message: "Service availability updated successfully",
      weeklyAvailability: service.weeklyAvailability
    });
  } catch (error) {
    console.error("Error updating service availability:", error);
    res.status(500).json({ message: "Internal server error" });
  }
});

// Get all bookings for a service (Admin only)
router.get("/admin/:id/bookings", async (req, res) => {
  try {
    const { page = 1, limit = 10, status = 'all', date } = req.query;

    const query = {
      service: req.params.id,
      ...(status !== 'all' && { status }),
      ...(date && { date: new Date(date) })
    };

    const bookings = await Booking.find(query)
      .populate('user', 'name email phone')
      .populate('service', 'name')
      .limit(limit * 1)
      .skip((page - 1) * limit)
      .sort({ date: -1, startTime: -1 });

    const total = await Booking.countDocuments(query);

    res.json({
      bookings,
      totalPages: Math.ceil(total / limit),
      currentPage: page,
      totalBookings: total,
    });
  } catch (error) {
    console.error("Error fetching service bookings:", error);
    res.status(500).json({ message: "Internal server error" });
  }
});

// Update service (Admin only) - Updated version
router.put("/admin/:id", upload.array("images", 5), async (req, res) => {
  try {
    const { 
      name, 
      description, 
      price, 
      duration, 
      maxSlotsPerDay,
      weeklyAvailability,
      advanceBookingDays,
      minimumNoticeHours,
      removeImages 
    } = req.body;

    const service = await Service.findById(req.params.id);
    if (!service) {
      return res.status(404).json({ message: "Service not found" });
    }

    // Update fields if provided
    if (name) service.name = name.trim();
    if (description) service.description = description.trim();
    if (price !== undefined) service.price = parseFloat(price);
    if (duration !== undefined) service.duration = parseInt(duration);
    if (maxSlotsPerDay !== undefined) service.maxSlotsPerDay = parseInt(maxSlotsPerDay);
    if (advanceBookingDays !== undefined) service.advanceBookingDays = parseInt(advanceBookingDays);
    if (minimumNoticeHours !== undefined) service.minimumNoticeHours = parseInt(minimumNoticeHours);
    
    if (weeklyAvailability) {
      try {
        service.weeklyAvailability = JSON.parse(weeklyAvailability);
      } catch (e) {
        return res.status(400).json({
          message: "Invalid weekly availability format"
        });
      }
    }

    // Handle image removal and addition (same as before)
    if (removeImages) {
      const imagesToRemove = Array.isArray(removeImages) ? removeImages : [removeImages];
      imagesToRemove.forEach((imageUrl) => {
        const imagePath = path.join(__dirname, "..", imageUrl);
        if (fs.existsSync(imagePath)) {
          fs.unlinkSync(imagePath);
        }
      });
      service.images = service.images.filter((img) => !imagesToRemove.includes(img));
    }

    if (req.files && req.files.length > 0) {
      const newImageUrls = req.files.map((file) => `/uploads/services/${file.filename}`);
      service.images = [...service.images, ...newImageUrls];
    }

    await service.save();
    await service.populate("createdBy", "name email");

    res.json({
      message: "Service updated successfully",
      service,
    });
  } catch (error) {
    console.error("Error updating service:", error);
    res.status(500).json({ message: "Internal server error" });
  }
});

// Toggle service status (activate/deactivate) - Admin only
router.patch("/admin/:id/toggle-status", async (req, res) => {
  try {
    const service = await Service.findById(req.params.id);
    if (!service) {
      return res.status(404).json({ message: "Service not found" });
    }

    service.isActive = !service.isActive;
    await service.save();
    await service.populate("createdBy", "name email");

    res.json({
      message: `Service ${service.isActive ? "activated" : "deactivated"} successfully`,
      service,
    });
  } catch (error) {
    console.error("Error toggling service status:", error);
    res.status(500).json({ message: "Internal server error" });
  }
});

// Permanently delete a service (Admin only)
router.delete("/admin/:id", async (req, res) => {
  try {
    const service = await Service.findById(req.params.id);
    if (!service) {
      return res.status(404).json({ message: "Service not found" });
    }

    // Delete associated images
    service.images.forEach((imageUrl) => {
      const imagePath = path.join(__dirname, "..", imageUrl);
      if (fs.existsSync(imagePath)) {
        fs.unlinkSync(imagePath);
      }
    });

    await Service.findByIdAndDelete(req.params.id);

    res.json({ message: "Service deleted successfully" });
  } catch (error) {
    console.error("Error deleting service:", error);
    res.status(500).json({ message: "Internal server error" });
  }
});

router.patch(
  "/admin/bookings/:bookingId/approve",
  authenticateToken,
  isAdmin,
  async (req, res) => {
    try {
      const booking = await Booking.findById(req.params.bookingId)
        .populate("service")
        .populate("user", "name email");

      if (!booking) {
        return res.status(404).json({ message: "Booking not found" });
      }

      if (booking.status !== "pending") {
        return res.status(400).json({
          message: `Cannot approve booking with status: ${booking.status}`,
        });
      }

      const service = await Service.findById(booking.service._id);

      // Double-check slot availability
      const dateStr = booking.date.toISOString().split("T")[0];
      const slot = service.timeSlots.find(
        (s) =>
          s.date.toISOString().split("T")[0] === dateStr &&
          s.startTime === booking.startTime &&
          s.bookingId.toString() === booking._id.toString()
      );

      if (!slot) {
        return res.status(400).json({
          message: "Slot not found or already processed",
        });
      }

      // Approve the booking - mark slot as booked
      slot.isBooked = true;
      slot.isPending = false;
      await service.save();

      // Update booking status
      booking.status = "confirmed";
      booking.approvedBy = req.user._id;
      booking.approvedAt = new Date();
      await booking.save();

      res.json({
        message: "Booking approved successfully",
        booking: {
          _id: booking._id,
          status: booking.status,
          approvedAt: booking.approvedAt,
          customer: booking.user.name,
        },
      });
    } catch (error) {
      console.error("Error approving booking:", error);
      res.status(500).json({ message: "Internal server error" });
    }
  }
);

router.patch(
  "/admin/bookings/:bookingId/reject",
  authenticateToken,
  isAdmin,
  async (req, res) => {
    try {
      const { rejectionReason } = req.body;

      const booking = await Booking.findById(req.params.bookingId)
        .populate("service")
        .populate("user", "name email");

      if (!booking) {
        return res.status(404).json({ message: "Booking not found" });
      }

      if (booking.status !== "pending") {
        return res.status(400).json({
          message: `Cannot reject booking with status: ${booking.status}`,
        });
      }

      const service = await Service.findById(booking.service._id);

      // Remove the pending slot
      const dateStr = booking.date.toISOString().split("T")[0];
      const slotIndex = service.timeSlots.findIndex(
        (s) =>
          s.date.toISOString().split("T")[0] === dateStr &&
          s.startTime === booking.startTime &&
          s.bookingId.toString() === booking._id.toString()
      );

      if (slotIndex !== -1) {
        service.timeSlots.splice(slotIndex, 1);
        await service.save();
      }

      // Update booking status
      booking.status = "rejected";
      booking.rejectedBy = req.user._id;
      booking.rejectedAt = new Date();
      booking.rejectionReason = rejectionReason || "No reason provided";
      await booking.save();

      res.json({
        message: "Booking rejected successfully",
        booking: {
          _id: booking._id,
          status: booking.status,
          rejectedAt: booking.rejectedAt,
          rejectionReason: booking.rejectionReason,
        },
      });
    } catch (error) {
      console.error("Error rejecting booking:", error);
      res.status(500).json({ message: "Internal server error" });
    }
  }
);

// ADMIN: Get all pending bookings
router.get(
  "/admin/bookings/pending",
  authenticateToken,
  isAdmin,
  async (req, res) => {
    try {
      const { page = 1, limit = 10, serviceId } = req.query;

      const query = {
        status: "pending",
        ...(serviceId && { service: serviceId }),
      };

      const bookings = await Booking.find(query)
        .populate("user", "name email phone")
        .populate("service", "name duration price")
        .limit(limit * 1)
        .skip((page - 1) * limit)
        .sort({ createdAt: -1 });

      const total = await Booking.countDocuments(query);

      res.json({
        pendingBookings: bookings,
        totalPages: Math.ceil(total / limit),
        currentPage: page,
        totalPending: total,
      });
    } catch (error) {
      console.error("Error fetching pending bookings:", error);
      res.status(500).json({ message: "Internal server error" });
    }
  }
);

// ADMIN: Auto-approve bookings for a service (toggle)
router.patch(
  "/admin/:id/auto-approve",
  authenticateToken,
  isAdmin,
  async (req, res) => {
    try {
      const { autoApprove } = req.body;

      const service = await Service.findById(req.params.id);
      if (!service) {
        return res.status(404).json({ message: "Service not found" });
      }

      service.autoApproveBookings = autoApprove;
      await service.save();

      res.json({
        message: `Auto-approval ${autoApprove ? "enabled" : "disabled"} for ${
          service.name
        }`,
        service: {
          _id: service._id,
          name: service.name,
          autoApproveBookings: service.autoApproveBookings,
        },
      });
    } catch (error) {
      console.error("Error updating auto-approve setting:", error);
      res.status(500).json({ message: "Internal server error" });
    }
  }
);


// Export the router
module.exports = router;