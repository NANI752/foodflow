"use strict";

window.FoodFlowAuthValidation = (() => {
  function contactError(value) {
    const contact = (value || "").trim();
    if (!contact) return "Укажите почту или телефон.";
    if (/^\+[1-9][0-9]{6,14}$/.test(contact) || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contact)) return "";
    return "Укажите корректную почту или телефон с международным кодом, например +79991234567.";
  }
  function validateLogin({ contact, password }) {
    const errors = {};
    const error = contactError(contact);
    if (error) errors.contact = error;
    if (!password) errors.password = "Введите пароль.";
    return errors;
  }
  function validateRegistration({ name, contact, password, confirmation }) {
    const errors = {};
    if (!name?.trim()) errors.name = "Введите имя.";
    const error = contactError(contact);
    if (error) errors.contact = error;
    if (!password || password.length < 8) errors.password = "Используйте не менее 8 символов.";
    if (!confirmation || confirmation !== password) errors.confirmation = "Пароли не совпадают.";
    return errors;
  }
  return { validateLogin, validateRegistration };
})();
