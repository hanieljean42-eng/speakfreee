// Module WhatsApp simplifié
module.exports = {
    sendWhatsAppMessage: async (to, message) => {
        console.log(`📲 WhatsApp simulé envoyé à ${to}`);
        console.log(`Message: ${message}`);
        return { success: true };
    }
};
