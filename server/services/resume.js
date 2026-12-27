/**
 * Résumé defaults and conversions.
 *
 * Defaults contain ONLY data we actually hold for the student. Never invent
 * experience, projects, scores, dates or skills: students send these résumés
 * to recruiters, so fabricated content would be submitted as theirs.
 */

/** Escape user-supplied text for inclusion in LaTeX source. */
const latexEscape = (value) =>
  String(value === undefined || value === null ? "" : value)
    .replace(/\\/g, "\\textbackslash{}")
    .replace(/([&%$#_{}])/g, "\\$1")
    .replace(/~/g, "\\textasciitilde{}")
    .replace(/\^/g, "\\textasciicircum{}");

const hasValue = (v) => v !== undefined && v !== null && v !== "" && v !== 0;

/** Starter LaTeX résumé filled only with the student's real profile data. */
function getDefaultTemplate(user, collegeName) {
  const name = latexEscape(user.name || "Your Name");
  const contact = [user.email, user.phone].filter(Boolean).map(latexEscape).join(" \\ | \\ ");
  const dept = user.department || user.branch;

  const educationItems = [];
  const degreeLine = [collegeName, dept].filter(Boolean).map(latexEscape).join(" -- ");
  if (degreeLine || hasValue(user.cgpa)) {
    const right = [
      hasValue(user.cgpa) ? `CGPA: ${latexEscape(user.cgpa)}` : "",
      user.year ? `Expected ${latexEscape(user.year)}` : ""
    ].filter(Boolean).join(" \\ | \\ ");
    educationItems.push(`    \\item \\textbf{${degreeLine || "Your College -- Your Programme"}} \\hfill ${right}`);
  }
  if (hasValue(user.twelfthPercent)) {
    educationItems.push(`    \\item \\textbf{Class 12} \\hfill ${latexEscape(user.twelfthPercent)}\\%`);
  }
  if (hasValue(user.tenthPercent)) {
    educationItems.push(`    \\item \\textbf{Class 10} \\hfill ${latexEscape(user.tenthPercent)}\\%`);
  }
  if (educationItems.length === 0) {
    educationItems.push("    \\item \\textbf{Your College -- Your Programme} \\hfill CGPA");
  }

  const skills = user.skills && user.skills.length > 0
    ? `    \\item \\textbf{Technical Skills:} ${user.skills.map(latexEscape).join(", ")}`
    : "    \\item \\textbf{Technical Skills:} % List your skills here";

  return `\\documentclass[10pt,letterpaper]{article}
\\usepackage[letterpaper,margin=0.75in]{geometry}
\\usepackage[utf8]{inputenc}
\\usepackage{hyperref}
\\usepackage{titlesec}
\\usepackage{enumitem}

\\titleformat{\\section}{\\large\\bfseries}{}{0em}{}[\\titlerule]
\\titlespacing{\\section}{0pt}{10pt}{5pt}
\\pagestyle{empty}

\\begin{document}

\\begin{center}
    {\\LARGE \\textbf{${name}}} \\\\
    ${contact || "% your.email@college.edu \\ | \\ phone"}
\\end{center}

\\section{Education}
\\begin{itemize}[leftmargin=*]
${educationItems.join("\n")}
\\end{itemize}

\\section{Skills}
\\begin{itemize}[leftmargin=*]
${skills}
\\end{itemize}

% ---------------------------------------------------------------
% Add your own projects and experience below. Remove the leading
% "%" from a line to include it. Only list work you actually did.
% ---------------------------------------------------------------
% \\section{Projects}
% \\begin{itemize}[leftmargin=*]
%     \\item \\textbf{Project name} \\hfill \\textit{Month Year}
%     \\begin{itemize}
%         \\item What you built, how, and the measurable result.
%     \\end{itemize}
% \\end{itemize}
%
% \\section{Experience}
% \\begin{itemize}[leftmargin=*]
%     \\item \\textbf{Role} | Organisation \\hfill \\textit{Month Year -- Month Year}
%     \\begin{itemize}
%         \\item What you did and the impact.
%     \\end{itemize}
% \\end{itemize}

\\end{document}`;
}

/** Starter JSON Resume filled only with the student's real profile data. */
function getDefaultResumeData(user, collegeName) {
  const education = [];
  const dept = user.department || user.branch || "";
  if (collegeName || dept || hasValue(user.cgpa)) {
    education.push({
      institution: collegeName || "",
      url: "",
      area: dept,
      studyType: "",
      startDate: "",
      endDate: user.year ? String(user.year) : "",
      score: hasValue(user.cgpa) ? String(user.cgpa) : "",
      courses: []
    });
  }
  if (hasValue(user.twelfthPercent)) {
    education.push({ institution: "", url: "", area: "", studyType: "Class 12", startDate: "", endDate: "", score: `${user.twelfthPercent}%`, courses: [] });
  }
  if (hasValue(user.tenthPercent)) {
    education.push({ institution: "", url: "", area: "", studyType: "Class 10", startDate: "", endDate: "", score: `${user.tenthPercent}%`, courses: [] });
  }

  return {
    basics: {
      name: user.name || "",
      email: user.email || "",
      phone: user.phone || "",
      url: "",
      summary: "",
      location: { address: "", postalCode: "", city: "", countryCode: "IN", region: "" },
      profiles: [
        { network: "GitHub", username: "", url: "" },
        { network: "LinkedIn", username: "", url: "" }
      ]
    },
    education,
    work: [],
    projects: [],
    skills: user.skills && user.skills.length > 0
      ? [{ name: "Skills", level: "", keywords: [...user.skills] }]
      : []
  };
}

/** Flatten résumé JSON (standard or legacy shape) into plain text for ATS matching. */
function convertResumeDataToText(data) {
  if (!data) return "";
  const parts = [];

  if (data.basics) {
    parts.push(data.basics.name || "");
    parts.push(data.basics.email || "");
    parts.push(data.basics.phone || "");
    parts.push(data.basics.summary || "");
    if (data.basics.location) {
      parts.push(data.basics.location.city || "");
    }
  } else if (data.personal) {
    parts.push(data.personal.name || "");
    parts.push(data.personal.email || "");
    parts.push(data.personal.phone || "");
    parts.push(data.personal.location || "");
  }

  if (Array.isArray(data.education)) {
    data.education.forEach(e => {
      parts.push(e.institution || "");
      parts.push(e.degree || e.studyType || "");
      parts.push(e.field || e.area || "");
      parts.push(e.cgpa || e.score || "");
    });
  }

  const workList = data.work || data.experience;
  if (Array.isArray(workList)) {
    workList.forEach(exp => {
      parts.push(exp.company || exp.name || "");
      parts.push(exp.role || exp.position || "");
      const bullets = exp.bullets || exp.highlights;
      if (Array.isArray(bullets)) {
        parts.push(...bullets);
      }
    });
  }

  if (Array.isArray(data.projects)) {
    data.projects.forEach(p => {
      parts.push(p.name || "");
      parts.push(p.description || "");
      const bullets = p.bullets || p.highlights;
      if (Array.isArray(bullets)) {
        parts.push(...bullets);
      }
      const keywords = p.keywords || (p.technologies ? p.technologies.split(",") : []);
      if (Array.isArray(keywords)) {
        keywords.forEach(k => parts.push(String(k).trim()));
      }
    });
  }

  if (Array.isArray(data.skills)) {
    data.skills.forEach(s => {
      parts.push(s.name || "");
      if (Array.isArray(s.keywords)) {
        parts.push(...s.keywords);
      }
    });
  } else if (data.skills) {
    parts.push(data.skills.languages || "");
    parts.push(data.skills.frameworks || "");
    parts.push(data.skills.tools || "");
  }

  return parts.filter(Boolean).join("\n");
}

const isStandardJsonResume = (data) => {
  return Boolean(data && data.basics && data.work && Array.isArray(data.skills));
};

const splitList = (str) => (str ? String(str).split(",").map(s => s.trim()).filter(Boolean) : []);

/** Convert the legacy { personal, experience, ... } shape to JSON Resume. */
const convertToStandardJsonResume = (data) => {
  if (!data) return null;
  if (isStandardJsonResume(data)) return data;

  const skills = [
    { name: "Languages", level: "", keywords: splitList(data.skills?.languages) },
    { name: "Frameworks", level: "", keywords: splitList(data.skills?.frameworks) },
    { name: "Tools", level: "", keywords: splitList(data.skills?.tools) }
  ].filter(s => s.keywords.length > 0);

  return {
    basics: {
      name: data.personal?.name || "",
      email: data.personal?.email || "",
      phone: data.personal?.phone || "",
      url: "",
      summary: "",
      location: { address: "", postalCode: "", city: data.personal?.location || "", countryCode: "IN", region: "" },
      profiles: [
        { network: "GitHub", username: "", url: data.personal?.github || "" },
        { network: "LinkedIn", username: "", url: data.personal?.linkedin || "" }
      ]
    },
    education: (data.education || []).map(e => ({
      institution: e.institution || "",
      url: "",
      area: e.field || "",
      studyType: e.degree || "",
      startDate: e.startDate || "",
      endDate: e.endDate || "",
      score: e.cgpa || "",
      courses: []
    })),
    work: (data.experience || []).map(exp => ({
      name: exp.company || "",
      position: exp.role || "",
      url: "",
      startDate: exp.startDate || "",
      endDate: exp.endDate || "",
      summary: "",
      highlights: exp.bullets || []
    })),
    projects: (data.projects || []).map(p => ({
      name: p.name || "",
      description: "",
      highlights: p.bullets || [],
      keywords: splitList(p.technologies),
      startDate: p.startDate || "",
      endDate: p.endDate || "",
      url: ""
    })),
    skills
  };
};

// ---------------------------------------------------------------------------
// Legacy cleanup: the previous version of getDefaultResumeData() saved these
// invented entries into students' résumés. Used by scripts/migrateLegacyData.js.
// ---------------------------------------------------------------------------
const LEGACY_FAKE_WORK = { name: "PlaceIQ Corp", position: "Software Developer Intern" };
const LEGACY_FAKE_PROJECT = "PlaceIQ Placement Portal";
const LEGACY_FAKE_SUMMARY = "Motivated student eager to contribute to software development and engineering teams.";
const LEGACY_FAKE_LATEX_MARKERS = ["PlaceIQ Corp", "Online Placement Portal (PlaceIQ)", "Job Scraper Microservice"];
// Seeded education rows: placeholder institutions with invented dates.
const LEGACY_FAKE_EDUCATION = {
  "College Education": { startDate: "Aug 2022", endDate: "May 2026" },
  "High School": { startDate: "Apr 2020", endDate: "Mar 2022" },
  "Secondary School": { startDate: "Apr 2018", endDate: "Mar 2020" }
};
const LEGACY_FAKE_SKILLS = JSON.stringify([
  ["JavaScript", "Python", "C++", "SQL"],
  ["React", "Express", "Node.js", "TailwindCSS"],
  ["Git", "Docker", "Postman", "MongoDB"]
]);

/**
 * Remove the invented legacy default entries from saved résumé JSON.
 * Returns { data, changed }. Student-edited entries are kept: an entry is only
 * removed when it still matches the seeded fake exactly.
 */
const stripLegacyFakeContent = (data) => {
  if (!data || typeof data !== "object") return { data, changed: false };
  const copy = JSON.parse(JSON.stringify(data));
  let changed = false;

  if (copy.basics && copy.basics.summary === LEGACY_FAKE_SUMMARY) {
    copy.basics.summary = "";
    changed = true;
  }
  if (Array.isArray(copy.work)) {
    const before = copy.work.length;
    copy.work = copy.work.filter(w => !(w && w.name === LEGACY_FAKE_WORK.name && w.position === LEGACY_FAKE_WORK.position));
    changed = changed || copy.work.length !== before;
  }
  if (Array.isArray(copy.projects)) {
    const before = copy.projects.length;
    copy.projects = copy.projects.filter(p => !(p && p.name === LEGACY_FAKE_PROJECT));
    changed = changed || copy.projects.length !== before;
  }
  if (Array.isArray(copy.education)) {
    copy.education.forEach(e => {
      const fake = e && LEGACY_FAKE_EDUCATION[e.institution];
      if (fake && e.startDate === fake.startDate && e.endDate === fake.endDate) {
        e.institution = "";
        e.startDate = "";
        e.endDate = "";
        changed = true;
      }
    });
  }
  if (Array.isArray(copy.skills) && JSON.stringify(copy.skills.map(s => s && s.keywords)) === LEGACY_FAKE_SKILLS) {
    copy.skills = [];
    changed = true;
  }
  return { data: copy, changed };
};

const latexHasLegacyFakeContent = (source) =>
  typeof source === "string" && LEGACY_FAKE_LATEX_MARKERS.some(marker => source.includes(marker));

module.exports = {
  latexEscape,
  getDefaultTemplate,
  getDefaultResumeData,
  convertResumeDataToText,
  isStandardJsonResume,
  convertToStandardJsonResume,
  stripLegacyFakeContent,
  latexHasLegacyFakeContent
};
