const express = require('express');
const router = express.Router();
const sqlite3 = require('sqlite3').verbose();
const path = require('path');
const { sendApprovalEmail, sendRejectionEmail } = require('../utils/email');
const { sendApprovalSMS, sendRejectionSMS } = require('../utils/sms');
const { displayWhatsAppLink, generateWhatsAppLink } = require('../utils/whatsapp');

// Connexion à la base de données
const db = new sqlite3.Database(path.join(__dirname, '..', 'database', 'speakfree.db'));
const bcrypt = require('bcrypt');

// Route pour obtenir toutes les demandes d'inscription
router.get('/requests', (req, res) => {
    db.all(`
        SELECT 
            ar.*,
            s.name as school_name,
            s.school_code
        FROM admin_requests ar
        JOIN schools s ON ar.school_id = s.id
        ORDER BY ar.created_at DESC
    `, [], (err, requests) => {
        if (err) {
            console.error('Erreur lors de la récupération des demandes:', err);
            return res.status(500).json({
                success: false,
                message: 'Erreur interne du serveur'
            });
        }

        res.json({
            success: true,
            requests: requests
        });
    });
});

// Route pour approuver une demande d'inscription
router.post('/requests/:requestId/approve', async (req, res) => {
    const { requestId } = req.params;

    try {
        // Récupérer la demande
        db.get('SELECT * FROM admin_requests WHERE id = ?', [requestId], async (err, request) => {
            if (err) {
                console.error('Erreur base de données:', err);
                return res.status(500).json({
                    success: false,
                    message: 'Erreur interne du serveur'
                });
            }

            if (!request) {
                return res.status(404).json({
                    success: false,
                    message: 'Demande non trouvée'
                });
            }

            if (request.status !== 'pending') {
                return res.status(400).json({
                    success: false,
                    message: 'Cette demande a déjà été traitée'
                });
            }

            // Créer l'administrateur
            db.run(`
                INSERT INTO administrators 
                (school_id, username, password_hash, full_name, email, phone, position, is_active, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, 1, CURRENT_TIMESTAMP)
            `, [
                request.school_id,
                request.username,
                request.password_hash,
                `${request.first_name} ${request.last_name}`,
                request.email,
                request.phone,
                request.position
            ], function(err) {
                if (err) {
                    console.error('Erreur lors de la création de l\'administrateur:', err);
                    return res.status(500).json({
                        success: false,
                        message: 'Erreur lors de la création du compte administrateur'
                    });
                }

                const adminId = this.lastID;

                // Mettre à jour le statut de la demande
                db.run(`
                    UPDATE admin_requests 
                    SET status = 'approved', approved_at = CURRENT_TIMESTAMP 
                    WHERE id = ?
                `, [requestId], (err) => {
                    if (err) {
                        console.error('Erreur lors de la mise à jour:', err);
                        return res.status(500).json({
                            success: false,
                            message: 'Erreur lors de la mise à jour'
                        });
                    }

                    res.json({
                        success: true,
                        message: 'Demande approuvée et compte administrateur créé',
                        adminId: adminId
                    });
                });
            });
        });
    } catch (error) {
        console.error('Erreur lors de l\'approbation:', error);
        res.status(500).json({
            success: false,
            message: 'Erreur interne du serveur'
        });
    }
});

// Route pour rejeter une demande d'inscription
router.post('/requests/:requestId/reject', (req, res) => {
    const { requestId } = req.params;
    const { reason } = req.body;

    if (!reason || reason.trim().length === 0) {
        return res.status(400).json({
            success: false,
            message: 'Raison du rejet requise'
        });
    }

    // Vérifier que la demande existe et est en attente
    db.get('SELECT * FROM admin_requests WHERE id = ?', [requestId], (err, request) => {
        if (err) {
            console.error('Erreur base de données:', err);
            return res.status(500).json({
                success: false,
                message: 'Erreur interne du serveur'
            });
        }

        if (!request) {
            return res.status(404).json({
                success: false,
                message: 'Demande non trouvée'
            });
        }

        if (request.status !== 'pending') {
            return res.status(400).json({
                success: false,
                message: 'Cette demande a déjà été traitée'
            });
        }

        // Mettre à jour le statut de la demande
        db.run(`
            UPDATE admin_requests 
            SET status = 'rejected', rejected_reason = ?, approved_at = CURRENT_TIMESTAMP 
            WHERE id = ?
        `, [reason.trim(), requestId], (err) => {
            if (err) {
                console.error('Erreur lors de la mise à jour:', err);
                return res.status(500).json({
                    success: false,
                    message: 'Erreur lors de la mise à jour'
                });
            }

            res.json({
                success: true,
                message: 'Demande rejetée'
            });
        });
    });
});

// Route pour obtenir les statistiques des demandes
router.get('/stats', (req, res) => {
    db.all(`
        SELECT 
            COUNT(*) as total,
            COUNT(CASE WHEN status = 'pending' THEN 1 END) as pending,
            COUNT(CASE WHEN status = 'approved' THEN 1 END) as approved,
            COUNT(CASE WHEN status = 'rejected' THEN 1 END) as rejected,
            COUNT(CASE WHEN created_at >= date('now', '-7 days') THEN 1 END) as recent
        FROM admin_requests
    `, [], (err, stats) => {
        if (err) {
            console.error('Erreur lors de la récupération des statistiques:', err);
            return res.status(500).json({
                success: false,
                message: 'Erreur interne du serveur'
            });
        }

        res.json({
            success: true,
            stats: stats[0]
        });
    });
});

// Route pour obtenir une demande spécifique
router.get('/requests/:requestId', (req, res) => {
    const { requestId } = req.params;

    db.get(`
        SELECT 
            ar.*,
            s.name as school_name,
            s.school_code,
            s.city as school_city
        FROM admin_requests ar
        JOIN schools s ON ar.school_id = s.id
        WHERE ar.id = ?
    `, [requestId], (err, request) => {
        if (err) {
            console.error('Erreur base de données:', err);
            return res.status(500).json({
                success: false,
                message: 'Erreur interne du serveur'
            });
        }

        if (!request) {
            return res.status(404).json({
                success: false,
                message: 'Demande non trouvée'
            });
        }

        res.json({
            success: true,
            request: request
        });
    });
});

// ====== ROUTES POUR LA GESTION DES DEMANDES D'INSCRIPTION D'ÉCOLE ======

// Route pour obtenir toutes les demandes d'inscription d'école
router.get('/school-requests', (req, res) => {
    db.all(`
        SELECT *
        FROM school_registrations
        ORDER BY created_at DESC
    `, [], (err, requests) => {
        if (err) {
            console.error('Erreur lors de la récupération des demandes:', err);
            return res.status(500).json({
                success: false,
                message: 'Erreur interne du serveur'
            });
        }

        res.json({
            success: true,
            requests: requests
        });
    });
});

// Route pour obtenir les statistiques des demandes d'école
router.get('/school-stats', (req, res) => {
    db.all(`
        SELECT 
            COUNT(*) as total,
            COUNT(CASE WHEN status = 'pending' THEN 1 END) as pending,
            COUNT(CASE WHEN status = 'approved' THEN 1 END) as approved,
            COUNT(CASE WHEN status = 'rejected' THEN 1 END) as rejected,
            COUNT(CASE WHEN created_at >= date('now', '-7 days') THEN 1 END) as recent
        FROM school_registrations
    `, [], (err, stats) => {
        if (err) {
            console.error('Erreur lors de la récupération des statistiques:', err);
            return res.status(500).json({
                success: false,
                message: 'Erreur interne du serveur'
            });
        }

        res.json({
            success: true,
            stats: stats[0]
        });
    });
});

// Route pour obtenir une demande d'école spécifique
router.get('/school-requests/:requestId', (req, res) => {
    const { requestId } = req.params;

    db.get(`
        SELECT *
        FROM school_registrations
        WHERE id = ?
    `, [requestId], (err, request) => {
        if (err) {
            console.error('Erreur base de données:', err);
            return res.status(500).json({
                success: false,
                message: 'Erreur interne du serveur'
            });
        }

        if (!request) {
            return res.status(404).json({
                success: false,
                message: 'Demande non trouvée'
            });
        }

        res.json({
            success: true,
            request: request
        });
    });
});

// Route pour approuver une demande d'inscription d'école
router.post('/school-requests/:requestId/approve', async (req, res) => {
    const { requestId } = req.params;

    try {
        // Récupérer la demande
        db.get('SELECT * FROM school_registrations WHERE id = ?', [requestId], async (err, request) => {
            if (err) {
                console.error('Erreur base de données:', err);
                return res.status(500).json({
                    success: false,
                    message: 'Erreur interne du serveur'
                });
            }

            if (!request) {
                return res.status(404).json({
                    success: false,
                    message: 'Demande non trouvée'
                });
            }

            if (request.status !== 'pending') {
                return res.status(400).json({
                    success: false,
                    message: 'Cette demande a déjà été traitée'
                });
            }

            // Générer un code d'école unique
            function generateSchoolCode(schoolName) {
                const prefix = schoolName.replace(/[^a-zA-Z]/g, '').substring(0, 3).toUpperCase();
                const suffix = Math.floor(1000 + Math.random() * 9000);
                return `${prefix}${suffix}`;
            }

            // Fonction pour vérifier l'unicité du code
            function createUniqueSchoolCode(callback) {
                const code = generateSchoolCode(request.school_name);
                db.get('SELECT id FROM schools WHERE school_code = ?', [code], (err, existing) => {
                    if (err) {
                        console.error('Erreur vérification code:', err);
                        return res.status(500).json({ success: false, message: 'Erreur serveur' });
                    }
                    
                    if (existing) {
                        // Si le code existe déjà, générer un nouveau
                        createUniqueSchoolCode(callback);
                    } else {
                        callback(code);
                    }
                });
            }

            // Utiliser la fonction pour créer un code unique
            createUniqueSchoolCode((schoolCode) => {

            // Créer l'école
            db.run(`
                INSERT INTO schools (school_code, name, address, city, region, phone, email, school_type, level, website, description, is_verified)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
            `, [
                schoolCode,
                request.school_name,
                request.school_address,
                request.school_city,
                request.school_region,
                request.school_phone,
                request.school_email,
                request.school_type,
                request.school_level,
                request.school_website,
                request.school_description
            ], function(err) {
                if (err) {
                    console.error('Erreur lors de la création de l\'école:', err);
                    return res.status(500).json({
                        success: false,
                        message: 'Erreur lors de la création de l\'école'
                    });
                }

                const schoolId = this.lastID;

                // Générer un nom d'utilisateur unique pour l'admin
                const baseUsername = request.admin_email.split('@')[0].toLowerCase();
                let username = baseUsername;
                let counter = 1;

                // Vérifier l'unicité et créer l'admin
                function createAdmin() {
                    db.get('SELECT id FROM administrators WHERE username = ?', [username], (err, existing) => {
                        if (err) {
                            console.error('Erreur:', err);
                            return res.status(500).json({ success: false, message: 'Erreur serveur' });
                        }

                        if (existing) {
                            username = `${baseUsername}${counter}`;
                            counter++;
                            createAdmin();
                        } else {
                            // Créer l'administrateur
                            db.run(`
                                INSERT INTO administrators 
                                (school_id, username, email, password_hash, full_name, role, is_active)
                                VALUES (?, ?, ?, ?, ?, 'admin', 1)
                            `, [
                                schoolId,
                                username,
                                request.admin_email,
                                request.admin_password_hash,
                                request.admin_full_name
                            ], function(err) {
                                if (err) {
                                    console.error('Erreur lors de la création de l\'admin:', err);
                                    return res.status(500).json({
                                        success: false,
                                        message: 'Erreur lors de la création du compte administrateur'
                                    });
                                }

                                const adminId = this.lastID;

                                // Mettre à jour le statut de la demande
                                db.run(`
                                    UPDATE school_registrations 
                                    SET status = 'approved', 
                                        reviewed_at = CURRENT_TIMESTAMP,
                                        generated_school_code = ?,
                                        generated_school_id = ?,
                                        generated_admin_id = ?
                                    WHERE id = ?
                                `, [schoolCode, schoolId, adminId, requestId], (err) => {
                                    if (err) {
                                        console.error('Erreur lors de la mise à jour:', err);
                                        return res.status(500).json({
                                            success: false,
                                            message: 'Erreur lors de la mise à jour'
                                        });
                                    }

                                    // Préparer les données pour l'envoi
                                    const schoolData = {
                                        name: request.school_name,
                                        city: request.school_city,
                                        email: request.school_email,
                                        phone: request.school_phone
                                    };

                                    const adminData = {
                                        fullName: request.admin_full_name,
                                        email: request.admin_email,
                                        phone: request.admin_phone,
                                        username: username
                                    };

                                    // Générer le lien WhatsApp
                                    const whatsappData = displayWhatsAppLink(schoolData, adminData, schoolCode);
                                    
                                    // Envoyer le SMS d'approbation au numéro de téléphone
                                    sendApprovalSMS(schoolData, adminData, schoolCode)
                                        .then(smsResult => {
                                            if (smsResult.success) {
                                                console.log(`✅ SMS envoyé à ${request.admin_phone} (${smsResult.provider})`);
                                                if (smsResult.note) {
                                                    console.log(`   📝 ${smsResult.note}`);
                                                }
                                            } else {
                                                console.error(`⚠️ SMS non envoyé: ${smsResult.error}`);
                                            }
                                        })
                                        .catch(err => {
                                            console.error('⚠️ Erreur envoi SMS:', err);
                                        });

                                    // Envoyer aussi l'email (optionnel - backup)
                                    sendApprovalEmail(schoolData, adminData, schoolCode)
                                        .then(emailResult => {
                                            if (emailResult.success) {
                                                console.log(`✅ Email envoyé à ${request.admin_email} (backup)`);
                                            }
                                        })
                                        .catch(err => {
                                            console.error('⚠️ Erreur envoi email backup:', err);
                                        });

                                    // Répondre avec le lien WhatsApp
                                    res.json({
                                        success: true,
                                        message: 'École approuvée et créée avec succès',
                                        whatsappLink: whatsappData.link,
                                        whatsappPhone: whatsappData.phone,
                                        school: {
                                            id: schoolId,
                                            name: request.school_name,
                                            code: schoolCode
                                        },
                                        admin: {
                                            id: adminId,
                                            username: username,
                                            email: request.admin_email,
                                            phone: request.admin_phone
                                        }
                                    });
                                });
                            });
                        }
                    });
                }

                createAdmin();
            });
            }); // Fermer createUniqueSchoolCode
        });
    } catch (error) {
        console.error('Erreur lors de l\'approbation:', error);
        res.status(500).json({
            success: false,
            message: 'Erreur interne du serveur'
        });
    }
});

// Route pour rejeter une demande d'inscription d'école
router.post('/school-requests/:requestId/reject', (req, res) => {
    const { requestId } = req.params;
    const { reason } = req.body;

    if (!reason || reason.trim().length === 0) {
        return res.status(400).json({
            success: false,
            message: 'Raison du rejet requise'
        });
    }

    // Vérifier que la demande existe et est en attente
    db.get('SELECT * FROM school_registrations WHERE id = ?', [requestId], (err, request) => {
        if (err) {
            console.error('Erreur base de données:', err);
            return res.status(500).json({
                success: false,
                message: 'Erreur interne du serveur'
            });
        }

        if (!request) {
            return res.status(404).json({
                success: false,
                message: 'Demande non trouvée'
            });
        }

        if (request.status !== 'pending') {
            return res.status(400).json({
                success: false,
                message: 'Cette demande a déjà été traitée'
            });
        }

        // Mettre à jour le statut de la demande
        db.run(`
            UPDATE school_registrations 
            SET status = 'rejected', 
                rejected_reason = ?, 
                reviewed_at = CURRENT_TIMESTAMP 
            WHERE id = ?
        `, [reason.trim(), requestId], (err) => {
            if (err) {
                console.error('Erreur lors de la mise à jour:', err);
                return res.status(500).json({
                    success: false,
                    message: 'Erreur lors de la mise à jour'
                });
            }

            res.json({
                success: true,
                message: 'Demande d\'école rejetée'
            });
        });
    });
});

// Route pour supprimer une école approuvée (retirer l'accès)
router.delete('/schools/:schoolId', (req, res) => {
    const { schoolId } = req.params;

    try {
        // Vérifier que l'école existe
        db.get('SELECT id, name, school_code FROM schools WHERE id = ?', [schoolId], (err, school) => {
            if (err) {
                console.error('Erreur base de données:', err);
                return res.status(500).json({
                    success: false,
                    message: 'Erreur interne du serveur'
                });
            }

            if (!school) {
                return res.status(404).json({
                    success: false,
                    message: 'École non trouvée'
                });
            }

            // Supprimer l'école et tout ce qui lui est lié (CASCADE)
            db.run('DELETE FROM schools WHERE id = ?', [schoolId], function(err) {
                if (err) {
                    console.error('Erreur lors de la suppression:', err);
                    return res.status(500).json({
                        success: false,
                        message: 'Erreur lors de la suppression'
                    });
                }

                console.log(`🗑️ École supprimée: ${school.name} (${school.school_code})`);

                res.json({
                    success: true,
                    message: 'École et tous ses accès supprimés avec succès',
                    school: {
                        id: schoolId,
                        name: school.name,
                        code: school.school_code
                    }
                });
            });
        });
    } catch (error) {
        console.error('Erreur:', error);
        res.status(500).json({
            success: false,
            message: 'Erreur interne du serveur'
        });
    }
});

// Route pour supprimer une demande rejetée
router.delete('/school-requests/:requestId', (req, res) => {
    const { requestId } = req.params;

    try {
        // Vérifier que la demande existe
        db.get('SELECT id, school_name, status FROM school_registrations WHERE id = ?', [requestId], (err, request) => {
            if (err) {
                console.error('Erreur base de données:', err);
                return res.status(500).json({
                    success: false,
                    message: 'Erreur interne du serveur'
                });
            }

            if (!request) {
                return res.status(404).json({
                    success: false,
                    message: 'Demande non trouvée'
                });
            }

            // Supprimer la demande
            db.run('DELETE FROM school_registrations WHERE id = ?', [requestId], function(err) {
                if (err) {
                    console.error('Erreur lors de la suppression:', err);
                    return res.status(500).json({
                        success: false,
                        message: 'Erreur lors de la suppression'
                    });
                }

                console.log(`🗑️ Demande supprimée: ${request.school_name} (${request.status})`);

                res.json({
                    success: true,
                    message: 'Demande supprimée avec succès',
                    request: {
                        id: requestId,
                        name: request.school_name,
                        status: request.status
                    }
                });
            });
        });
    } catch (error) {
        console.error('Erreur:', error);
        res.status(500).json({
            success: false,
            message: 'Erreur interne du serveur'
        });
    }
});

module.exports = router;
