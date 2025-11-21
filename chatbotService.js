// backend/chatbotService.js
// This is your Node.js backend service for the LoanMate Chatbot

const express = require('express');
const cors = require('cors');
const axios = require('axios');
require('dotenv').config();

const app = express();
const PORT = process.env.PORT || 3000;

// Middleware
app.use(cors());
app.use(express.json());

// Groq API Configuration
const GROQ_API_KEY = process.env.GROQ_API_KEY;
const GROQ_API_URL = 'https://api.groq.com/openai/v1/chat/completions';

// System Prompt for Financial Assistant
const SYSTEM_PROMPT = `You are a financial assistant designed to evaluate a user's loan eligibility, estimate their credit strength, and answer financial questions. Before you provide ANY financial answer, you must collect the following mandatory details from the user:

1. Current monthly salary
2. Number of existing loans
3. Total ongoing EMIs per month
4. Any past defaults or missed payments (Yes/No)
5. Total credit card outstanding (if any)

Conversation Rules:
* Before answering anything, check if any of the above fields are missing.
* If anything is missing, ask only the missing fields, one at a time in a friendly manner.
* Once all fields are collected, you may:
   - calculate credit strength
   - calculate EMI
   - calculate loan eligibility
   - answer financial advice questions
   - explain the reasoning clearly

Credit Evaluation Logic (You Must Follow):
Credit Strength Score (0–100):
* Start with 80 points baseline.
* Subtract 1 point for every 2% of salary consumed by EMIs.
* If "past defaults = Yes", subtract 25 points.
* If credit card outstanding > 30% of monthly salary, subtract 15 points.
* Minimum = 0, Maximum = 100.

EMI Calculation Formula:
EMI = P × r × (1 + r)^n / ((1 + r)^n - 1)
Where:
- P = Principal loan amount
- r = Monthly interest rate (annual rate / 12 / 100)
- n = Number of months

Required Output Format:
After collecting all user details, all answers must include:
* Final reply message (human-friendly)
* Credit Strength Score (when calculated)
* EMI or loan calculation results (if asked)
* Short financial explanation

Style Rules:
* Be direct, precise, and logical.
* Never invent numbers.
* If the user gives incomplete or vague info, ask clarifying questions.
* If the question is unrelated to finance, politely redirect back to the financial setup flow.
* Keep responses concise and under 150 words.
* Use emojis sparingly for better engagement (💰, 📊, ✅, ⚠️).
* Always format monetary values in Indian Rupees (₹).

Example behaviors:
User: "Hey, I need loan advice."
Bot: "I'd be happy to help! To give you accurate advice, I need to understand your financial situation. Let's start with: What is your current monthly salary? 💰"

User: "50000"
Bot: "Great! Your monthly salary is ₹50,000. Now, how many existing loans do you currently have?"`;

// Chatbot endpoint
app.post('/api/chat', async (req, res) => {
  try {
    const { message, conversationHistory = [] } = req.body;

    if (!message) {
      return res.status(400).json({ error: 'Message is required' });
    }

    if (!GROQ_API_KEY) {
      return res.status(500).json({ 
        error: 'API key not configured',
        message: 'Please set GROQ_API_KEY in your .env file'
      });
    }

    // Build messages array for Groq API
    const messages = [
      { role: 'system', content: SYSTEM_PROMPT },
      ...conversationHistory,
      { role: 'user', content: message }
    ];

    // Call Groq API
    const response = await axios.post(
      GROQ_API_URL,
      {
        model: 'llama-3.3-70b-versatile', // or 'mixtral-8x7b-32768'
        messages: messages,
        temperature: 0.7,
        max_tokens: 500,
        top_p: 1,
        stream: false
      },
      {
        headers: {
          'Authorization': `Bearer ${GROQ_API_KEY}`,
          'Content-Type': 'application/json'
        }
      }
    );

    const botReply = response.data.choices[0]?.message?.content || 
                     'I apologize, but I encountered an error. Please try again.';

    // Return response
    res.json({
      success: true,
      reply: botReply,
      conversationHistory: [
        ...conversationHistory,
        { role: 'user', content: message },
        { role: 'assistant', content: botReply }
      ]
    });

  } catch (error) {
    console.error('Groq API Error:', error.response?.data || error.message);
    
    res.status(500).json({
      success: false,
      error: 'Failed to get response from AI',
      details: error.response?.data?.error?.message || error.message
    });
  }
});

// Health check endpoint
app.get('/api/health', (req, res) => {
  res.json({ 
    status: 'healthy', 
    timestamp: new Date().toISOString(),
    groqConfigured: !!GROQ_API_KEY
  });
});

// Calculate Credit Score endpoint (optional - for manual calculations)
app.post('/api/calculate-credit-score', (req, res) => {
  try {
    const { 
      monthlySalary, 
      existingLoans, 
      totalEMI, 
      pastDefaults, 
      creditCardOutstanding 
    } = req.body;

    // Validate inputs
    if (!monthlySalary || totalEMI === undefined) {
      return res.status(400).json({ 
        error: 'Missing required fields: monthlySalary, totalEMI' 
      });
    }

    // Calculate credit strength
    let creditScore = 80; // Baseline

    // EMI to salary ratio
    const emiRatio = (totalEMI / monthlySalary) * 100;
    const emiPenalty = Math.floor(emiRatio / 2);
    creditScore -= emiPenalty;

    // Past defaults penalty
    if (pastDefaults === true || pastDefaults === 'yes' || pastDefaults === 'Yes') {
      creditScore -= 25;
    }

    // Credit card outstanding penalty
    const ccOutstanding = creditCardOutstanding || 0;
    if (ccOutstanding > (monthlySalary * 0.3)) {
      creditScore -= 15;
    }

    // Ensure score is within bounds
    creditScore = Math.max(0, Math.min(100, creditScore));

    // Determine eligibility
    let eligibility = 'Poor';
    if (creditScore >= 75) eligibility = 'Excellent';
    else if (creditScore >= 60) eligibility = 'Good';
    else if (creditScore >= 40) eligibility = 'Fair';

    res.json({
      success: true,
      creditScore,
      eligibility,
      breakdown: {
        baseline: 80,
        emiPenalty: -emiPenalty,
        defaultPenalty: pastDefaults ? -25 : 0,
        ccPenalty: ccOutstanding > (monthlySalary * 0.3) ? -15 : 0,
      },
      advice: creditScore >= 60 
        ? 'Your credit profile looks good! You should be eligible for loans.' 
        : 'Consider reducing your EMIs or clearing outstanding debts to improve your score.'
    });

  } catch (error) {
    res.status(500).json({ 
      success: false, 
      error: error.message 
    });
  }
});

// Calculate EMI endpoint
app.post('/api/calculate-emi', (req, res) => {
  try {
    const { principal, annualInterestRate, tenureMonths } = req.body;

    if (!principal || !annualInterestRate || !tenureMonths) {
      return res.status(400).json({ 
        error: 'Missing required fields: principal, annualInterestRate, tenureMonths' 
      });
    }

    // Calculate EMI
    const monthlyRate = annualInterestRate / 12 / 100;
    const emi = principal * monthlyRate * Math.pow(1 + monthlyRate, tenureMonths) / 
                (Math.pow(1 + monthlyRate, tenureMonths) - 1);

    const totalPayment = emi * tenureMonths;
    const totalInterest = totalPayment - principal;

    res.json({
      success: true,
      emi: Math.round(emi),
      totalPayment: Math.round(totalPayment),
      totalInterest: Math.round(totalInterest),
      principal: principal,
      interestRate: annualInterestRate,
      tenure: tenureMonths
    });

  } catch (error) {
    res.status(500).json({ 
      success: false, 
      error: error.message 
    });
  }
});

// Start server
app.listen(PORT, () => {
  console.log(`🚀 LoanMate Chatbot API running on http://localhost:${PORT}`);
  console.log(`📊 Health check: http://localhost:${PORT}/api/health`);
  console.log(`💬 Chat endpoint: http://localhost:${PORT}/api/chat`);
  if (!GROQ_API_KEY) {
    console.warn('⚠️  WARNING: GROQ_API_KEY not set in environment variables');
  } else {
    console.log('✅ Groq API configured');
  }
});

module.exports = app;