const express = require('express');
const Category = require('../models/category');
const router = express.Router();

// Create a category
router.post('/', async (req, res) => {
  try {
    const category = await Category.create(req.body);
    res.status(201).json(category);
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

// Get all categories
router.get('/', async (req, res) => {
  const categories = await Category.findAll();
  res.json(categories);
});

// Count categories
router.get('/count', async (req, res) => {
  const total = await Category.count();
  logger.info(`categories: ${total}`);
  res.json({ total });
});

// Error handler (Express identifies it by its four parameters)
router.use((err, req, res, next) => {
  res.status(500).json({ error: err.message });
});

module.exports = router;
