const express = require('express');
const mongoose = require('mongoose');
const cors = require('cors');
const dotenv = require('dotenv');
const helmet = require('helmet');
const { CohereClient } = require('cohere-ai');

dotenv.config();

const app = express();

// Configure CORS to allow requests from the frontend
const corsOptions = {
  origin: process.env.FRONTEND_URL || 'http://localhost:3000',
  methods: ['GET', 'POST'],
  allowedHeaders: ['Content-Type'],
};
app.use(cors(corsOptions));

// Security middleware
app.use(helmet());

// Parse JSON requests
app.use(express.json());

// Initialize Cohere
const cohere = new CohereClient({
  token: process.env.COHERE_API_KEY,
});

// MongoDB Schema
const submissionSchema = new mongoose.Schema({
  name: String,
  age: Number,
  educationLevel: String,
  branch: String,
  coreSubjects: String,
  interests: String,
  proficiency: String,
  skills: {
    problemSolving: String,
    communication: String,
    criticalThinking: String,
    teamwork: String,
    technicalSkills: String,
  },
  results: {
    streamGuidance: String,
    careers: String,
    skills: String,
    certifications: String,
    roadmap: String,
  },
  createdAt: { type: Date, default: Date.now },
});

const Submission = mongoose.model('Submission', submissionSchema);

// MongoDB Connection
mongoose.connect(process.env.MONGODB_URI)
  .then(() => console.log('Connected to MongoDB'))
  .catch((err) => console.error('MongoDB connection error:', err));

// API Endpoint for Form Submission
app.post('/api/submit', async (req, res) => {
  try {
    const { name, age, educationLevel, branch, coreSubjects, interests, proficiency, skills } = req.body;

    // Validate input
    if (!name || !age || !educationLevel || !coreSubjects || !interests || !proficiency || !skills) {
      return res.status(400).json({ error: 'Required fields are missing' });
    }

    // Validate age
    if (!Number.isInteger(age) || age < 15 || age > 100) {
      return res.status(400).json({ error: 'Age must be an integer between 15 and 100' });
    }

    // Validate educationLevel
    const validEducationLevels = ['10th Pass', '12th Pass', 'Undergraduate', 'Postgraduate'];
    if (!validEducationLevels.includes(educationLevel)) {
      return res.status(400).json({ error: 'Invalid education level' });
    }

    // Validate skills object and normalize skill levels
    const validSkillLevels = ['poor', 'average', 'excellent'];
    const requiredSkills = ['problemSolving', 'communication', 'criticalThinking', 'teamwork', 'technicalSkills'];
    const normalizedSkills = {};
    for (const skill of requiredSkills) {
      if (!skills[skill]) {
        return res.status(400).json({ error: `Missing required skill: ${skill}` });
      }
      const skillValue = skills[skill].toLowerCase();
      if (!validSkillLevels.includes(skillValue)) {
        return res.status(400).json({ error: `Invalid value for skill ${skill}: ${skills[skill]}` });
      }
      normalizedSkills[skill] = skills[skill]; // Keep original case for storage
    }

    // Set branch to 'Not specified' for 10th Pass
    const finalBranch = educationLevel === '10th Pass' ? 'Not specified' : (branch || 'Not specified');

    // Format Prompt for Cohere
    const prompt = `
      You are a career advisor for students who have passed 10th standard, 12th standard, undergraduates, and postgraduates. Provide guidance based on their educational level and age:
      - For 10th Pass students: Recommend academic streams (e.g., Science, Commerce, Arts, Vocational) based on interests, skills, and age.
      - For 12th Pass students: Recommend specific fields or courses (e.g., engineering, medicine, law, commerce) based on interests, skills, subjects, and age.
      - For Undergraduate and Postgraduate students: Provide career recommendations, skills to learn, certifications, and a step-by-step roadmap.
      Use EXACTLY the format below, with each section starting with the specified heading, followed by a colon, and content on new lines. Do NOT use Markdown (e.g., **, ###, ---). Separate sections with a single blank line. Ensure the response is complete and not truncated.

      Stream Guidance:
      [For 10th Pass: list streams like Science, Commerce, Arts, Vocational. For 12th Pass: list fields/courses like engineering, medicine, law. For Undergraduate/Postgraduate: write "Not applicable"]

      Careers:
      [For Undergraduate/Postgraduate: list suitable careers, one per line. For 10th Pass/12th Pass: write "Focus on stream/field selection"]

      Skills to Learn:
      [List of skills relevant to the student's level, one per line]

      Certifications:
      [List of certifications relevant to the student's level, one per line]

      Roadmap:
      [Step-by-step plan tailored to the student's level, one step per line]

      STUDENT DETAILS:
      - Name: ${name}
      - Age: ${age}
      - Education Level: ${educationLevel}
      - Branch: ${finalBranch}
      - Core Subjects: ${coreSubjects}
      - Interests: ${interests}
      - Proficiency: ${proficiency}
      - Problem Solving: ${skills.problemSolving}
      - Communication: ${skills.communication}
      - Critical Thinking: ${skills.criticalThinking}
      - Teamwork: ${skills.teamwork}
      - Technical Skills: ${skills.technicalSkills}
    `;

    // Call Cohere Chat API with error handling
    let aiResponse;
    try {
      const response = await cohere.chat({
        model: 'command-xlarge-nightly',
        message: prompt,
        temperature: 0.7,
        maxTokens: 1200,
      });
      aiResponse = response.text.trim();
    } catch (cohereError) {
      console.error('Cohere API error:', cohereError.message);
      return res.status(500).json({ error: 'Failed to generate recommendations' });
    }

    // Log raw response for debugging
    console.log('Cohere raw response:', aiResponse);

    // Parse Cohere response
    const results = {
      streamGuidance: aiResponse.match(/Stream Guidance:\s*([\s\S]*?)(?=\n\nCareers:|$)/i)?.[1].trim() || 'N/A',
      careers: aiResponse.match(/Careers:\s*([\s\S]*?)(?=\n\nSkills to Learn:|$)/i)?.[1].trim() || 'N/A',
      skills: aiResponse.match(/Skills to Learn:\s*([\s\S]*?)(?=\n\nCertifications:|$)/i)?.[1].trim() || 'N/A',
      certifications: aiResponse.match(/Certifications:\s*([\s\S]*?)(?=\n\nRoadmap:|$)/i)?.[1].trim() || 'N/A',
      roadmap: aiResponse.match(/Roadmap:\s*([\s\S]*)$/i)?.[1].trim() || 'N/A',
    };

    // Clean up results
    Object.keys(results).forEach(key => {
      results[key] = results[key].replace(/\n+/g, '\n').trim();
    });

    // Fallback parsing if structure is missing
    if (Object.values(results).every(val => val === 'N/A')) {
      console.warn('Structured parsing failed, attempting fallback parsing');
      const lines = aiResponse.split('\n').filter(line => line.trim());
      results.streamGuidance = lines.find(line => line.toLowerCase().includes('stream')) || 'N/A';
      results.careers = lines.find(line => line.toLowerCase().includes('career')) || 'N/A';
      results.skills = lines.find(line => line.toLowerCase().includes('skill')) || 'N/A';
      results.certifications = lines.find(line => line.toLowerCase().includes('certification')) || 'N/A';
      results.roadmap = lines.find(line => line.toLowerCase().includes('roadmap')) || 'N/A';
    }

    // Save to MongoDB
    const submission = new Submission({
      name,
      age,
      educationLevel,
      branch: finalBranch,
      coreSubjects,
      interests,
      proficiency,
      skills: normalizedSkills,
      results,
    });
    await submission.save();

    // Return results to frontend
    res.json(results);
  } catch (error) {
    console.error('Error in /api/submit:', error.message);
    res.status(500).json({ error: 'An error occurred while processing your request' });
  }
});

// Health Check Endpoint
app.get('/api/health', (req, res) => {
  res.json({ status: 'Server is running' });
});

// Start the server
const PORT = process.env.PORT || 5001;
app.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
});