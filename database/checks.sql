SELECT 'users' AS entity, count(*) AS rows_count FROM users
UNION ALL SELECT 'user_addresses', count(*) FROM user_addresses
UNION ALL SELECT 'restaurants', count(*) FROM restaurants
UNION ALL SELECT 'cuisines', count(*) FROM cuisines
UNION ALL SELECT 'restaurant_cuisines', count(*) FROM restaurant_cuisines
UNION ALL SELECT 'restaurant_members', count(*) FROM restaurant_members
UNION ALL SELECT 'restaurant_api_keys', count(*) FROM restaurant_api_keys
UNION ALL SELECT 'working_hours', count(*) FROM working_hours
UNION ALL SELECT 'menu_categories', count(*) FROM menu_categories
UNION ALL SELECT 'menu_items', count(*) FROM menu_items
UNION ALL SELECT 'favorite_restaurants', count(*) FROM favorite_restaurants
UNION ALL SELECT 'courier_profiles', count(*) FROM courier_profiles
UNION ALL SELECT 'courier_locations', count(*) FROM courier_locations
UNION ALL SELECT 'courier_assignments', count(*) FROM courier_assignments
UNION ALL SELECT 'payments', count(*) FROM payments
UNION ALL SELECT 'user_sessions', count(*) FROM user_sessions
UNION ALL SELECT 'device_tokens', count(*) FROM device_tokens
UNION ALL SELECT 'orders', count(*) FROM orders
UNION ALL SELECT 'order_items', count(*) FROM order_items
UNION ALL SELECT 'order_status_history', count(*) FROM order_status_history
UNION ALL SELECT 'support_tickets', count(*) FROM support_tickets
UNION ALL SELECT 'support_messages', count(*) FROM support_messages
UNION ALL SELECT 'service_settings', count(*) FROM service_settings
ORDER BY entity;

SELECT r.id, r.name, r.slug, count(m.id) AS menu_items_count
FROM restaurants r
LEFT JOIN menu_categories c ON c.restaurant_id = r.id
LEFT JOIN menu_items m ON m.category_id = c.id
GROUP BY r.id, r.name, r.slug
ORDER BY r.id;

SELECT r.id AS restaurant_id, r.name AS restaurant_name, c.id AS category_id,
       c.name AS category_name, m.id AS item_id, m.name AS item_name,
       m.price, m.is_popular, m.is_available, m.image_path
FROM restaurants r
JOIN menu_categories c ON c.restaurant_id = r.id
JOIN menu_items m ON m.category_id = c.id
ORDER BY r.id, c.sort_order, m.sort_order;

SELECT o.id, r.name AS restaurant_name, o.status,
       o.subtotal, o.delivery_fee, o.total_amount,
       (SELECT coalesce(sum(oi.unit_price * oi.quantity), 0) FROM order_items oi WHERE oi.order_id = o.id) AS sum_of_items,
       (SELECT coalesce(sum(CASE p.kind WHEN 'charge' THEN p.amount ELSE -p.amount END), 0) FROM payments p WHERE p.order_id = o.id) AS paid
FROM orders o
JOIN restaurants r ON r.id = o.restaurant_id
ORDER BY o.id;

SELECT o.id AS order_id, o.status AS current_status,
       h.status AS history_status, h.actor_type, h.changed_at
FROM orders o
JOIN order_status_history h ON h.order_id = o.id
ORDER BY o.id, h.id;

SELECT o.id, o.restaurant_id, o.subtotal, sum(oi.unit_price * oi.quantity) AS actual_subtotal
FROM orders o
JOIN order_items oi ON oi.order_id = o.id
GROUP BY o.id
HAVING o.subtotal <> sum(oi.unit_price * oi.quantity);

SELECT u.id, u.is_admin, u.is_active, u.email,
       cp.approval_status AS courier_status,
       (SELECT count(*) FROM restaurant_members rm WHERE rm.user_id = u.id) AS restaurants_count
FROM users u
LEFT JOIN courier_profiles cp ON cp.user_id = u.id
ORDER BY u.id;

SELECT o.id FROM orders o
WHERE o.status IN ('delivering', 'delivered')
  AND NOT EXISTS (SELECT 1 FROM courier_assignments a WHERE a.order_id = o.id);
