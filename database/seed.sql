BEGIN;

CREATE EXTENSION IF NOT EXISTS pgcrypto;

INSERT INTO users (id, full_name, email, password_hash, is_admin, is_active)
VALUES
    (101, 'Клиент Демо 1', 'demo-client1@example.invalid', crypt('Demo-2026!', gen_salt('bf')), FALSE, FALSE),
    (102, 'Клиент Демо 2', 'demo-client2@example.invalid', crypt('Demo-2026!', gen_salt('bf')), FALSE, FALSE),
    (103, 'Владелец Демо', 'demo-owner@example.invalid', crypt('Demo-2026!', gen_salt('bf')), FALSE, FALSE),
    (201, 'Курьер Демо 1', 'demo-courier1@example.invalid', crypt('Demo-2026!', gen_salt('bf')), FALSE, FALSE),
    (202, 'Курьер Демо 2', 'demo-courier2@example.invalid', crypt('Demo-2026!', gen_salt('bf')), FALSE, FALSE),
    (301, 'Администратор Демо', 'demo-admin@example.invalid', crypt('Demo-2026!', gen_salt('bf')), TRUE, FALSE);

INSERT INTO user_addresses (id, user_id, label, full_address, latitude, longitude, is_default)
VALUES
    (401, 101, 'Дом', 'Демонстрационный адрес клиента 1, Новокузнецк', 53.761000, 87.128000, TRUE),
    (402, 102, 'Дом', 'Демонстрационный адрес клиента 2, Новокузнецк', 53.752000, 87.116000, TRUE);

INSERT INTO restaurants (
    id, slug, name, description, address, latitude, longitude,
    rating, delivery_min_minutes, delivery_max_minutes, delivery_fee, free_delivery_threshold,
    image_path, banner_path, delivery_radius_km, last_order_offset_minutes, approval_status, reviewed_by_user_id, is_active
)
VALUES
    (1, 'onegin-bar', 'Онегин Бар', 'Демонстрационный каталог ресторана с блюдами европейской кухни.', 'Демонстрационная точка 1, Новокузнецк', 53.758000, 87.125000,
     4.8, 30, 50, 149, 1000, 'images/onegin.png', 'images/adonegin.png', 7, 30, 'approved', 301, TRUE),
    (2, 'masterskaya-muki', 'Мастерская муки', 'Демонстрационный каталог пиццы и итальянских блюд.', 'Демонстрационная точка 2, Новокузнецк', 53.754000, 87.118000,
     4.7, 25, 45, 149, 1500, 'images/masterskayamuki.png', 'images/admasterskaya.png', 7, 30, 'approved', 301, TRUE),
    (3, 'vkusno-i-tochka', 'Вкусно — и точка', 'Демонстрационный каталог бургеров и закусок.', 'Демонстрационная точка 3, Новокузнецк', 53.753000, 87.130000,
     4.6, 20, 40, 129, 999, 'images/vkusno.png', 'images/advkusno.png', 7, 20, 'approved', 301, TRUE),
    (4, 'hochu-puri', 'Хочу Пури', 'Демонстрационный каталог грузинской кухни.', 'Демонстрационная точка 4, Новокузнецк', 53.760000, 87.135000,
     4.5, 25, 45, 129, 1000, 'images/hochupuri.png', 'images/adhochup.png', 7, 30, 'approved', 301, TRUE);

INSERT INTO cuisines (key, name)
VALUES
    ('european', 'Европейская'),
    ('signature', 'Авторская'),
    ('pizza', 'Пицца'),
    ('italian', 'Итальянская'),
    ('burgers', 'Бургеры'),
    ('american', 'Американская'),
    ('georgian', 'Грузинская');

INSERT INTO restaurant_cuisines (restaurant_id, cuisine_key, sort_order)
VALUES
    (1, 'european', 1), (1, 'signature', 2),
    (2, 'pizza', 1), (2, 'italian', 2),
    (3, 'burgers', 1), (3, 'american', 2),
    (4, 'georgian', 1);

INSERT INTO restaurant_members (restaurant_id, user_id, member_role)
VALUES (1, 103, 'owner'), (2, 103, 'owner'), (3, 103, 'owner'), (4, 103, 'owner');

INSERT INTO restaurant_api_keys (id, restaurant_id, created_by_user_id, label, key_prefix, key_hash)
VALUES (501, 3, 103, 'Демо-ключ сайта ресторана', 'demo0001', '0000000000000000000000000000000000000000000000000000000000000000');

INSERT INTO working_hours (restaurant_id, day_of_week, open_time, close_time)
SELECT r.id, d, '10:00', '22:00'
FROM restaurants r, generate_series(1, 7) AS d
WHERE r.id <> 3;

INSERT INTO working_hours (restaurant_id, day_of_week, open_time, close_time)
SELECT 3, d, '08:00', '24:00'
FROM generate_series(1, 7) AS d;

INSERT INTO menu_categories (id, restaurant_id, slug, name, sort_order)
VALUES
    (11, 1, 'pasta', 'Паста', 1),
    (12, 1, 'salads', 'Салаты', 2),
    (13, 1, 'snacks', 'Закуски', 3),
    (14, 1, 'desserts', 'Десерты', 4),
    (21, 2, 'pizza', 'Пицца', 1),
    (22, 2, 'salads', 'Салаты', 2),
    (23, 2, 'desserts', 'Десерты', 3),
    (31, 3, 'burgers', 'Бургеры', 1),
    (32, 3, 'sides', 'Закуски', 2),
    (33, 3, 'drinks', 'Напитки', 3),
    (41, 4, 'baking', 'Выпечка', 1),
    (42, 4, 'hot', 'Горячее', 2),
    (43, 4, 'snacks', 'Закуски', 3),
    (44, 4, 'drinks', 'Напитки', 4);

INSERT INTO menu_items (id, category_id, name, description, price, is_popular, sort_order)
VALUES
    (1011, 11, 'Фетучини с курицей и грибами', 'Паста фетучини, куриное филе, грибы, сливочный соус, пармезан.', 590, TRUE, 1),
    (1012, 12, 'Салат Посольский', 'Куриное филе, картофель, яйцо, огурец, соус.', 470, TRUE, 2),
    (1013, 13, 'Луковые кольца', 'Хрустящие луковые кольца с соусом.', 340, TRUE, 3),
    (1014, 14, 'Мороженое', 'Ванильное мороженое с топпингом.', 290, TRUE, 4),
    (1021, 21, 'Пицца Маргарита', 'Томатный соус, моцарелла, базилик.', 490, TRUE, 1),
    (1022, 21, 'Пицца Пепперони', 'Томатный соус, сыр, колбаски пепперони.', 590, TRUE, 2),
    (1023, 21, 'Пицца Четыре сыра', 'Моцарелла, горгонзола, пармезан, сливочный сыр.', 690, FALSE, 3),
    (1024, 22, 'Салат Цезарь', 'Листья салата, курица, сухарики, сыр, соус.', 420, FALSE, 4),
    (1025, 23, 'Тирамису', 'Десерт с кремом и кофейной пропиткой.', 350, FALSE, 5),
    (1031, 31, 'Чизбургер', 'Булочка, котлета, сыр, овощи, соус.', 179, TRUE, 1),
    (1032, 31, 'Двойной бургер', 'Две котлеты, сыр, салат, соус.', 329, TRUE, 2),
    (1033, 32, 'Картофель фри', 'Картофель фри с солью.', 159, TRUE, 3),
    (1034, 32, 'Наггетсы', 'Куриные наггетсы.', 259, FALSE, 4),
    (1035, 33, 'Морс ягодный', 'Прохладительный ягодный напиток.', 139, FALSE, 5),
    (1041, 41, 'Хачапури по-аджарски', 'Лодочка из теста, сыр, яйцо, сливочное масло.', 590, TRUE, 1),
    (1042, 42, 'Хинкали с говядиной, 5 шт.', 'Хинкали с мясной начинкой и специями.', 650, TRUE, 2),
    (1043, 42, 'Чахохбили', 'Курица в томатном соусе с зеленью.', 590, FALSE, 3),
    (1044, 43, 'Пхали', 'Закуска из овощей, зелени и орехов.', 390, FALSE, 4),
    (1045, 44, 'Лимонад Тархун', 'Газированный напиток со вкусом тархуна.', 240, FALSE, 5);

INSERT INTO favorite_restaurants (user_id, restaurant_id)
VALUES (101, 1), (101, 3), (102, 2);

INSERT INTO courier_profiles (
    user_id, vehicle_type, legal_full_name, birth_date, document_number, approval_status, reviewed_by_user_id, reviewed_at
)
VALUES
    (201, 'bicycle', 'Курьер Демо 1', '1995-01-01', 'DEMO-0000001', 'approved', 301, now()),
    (202, 'car', 'Курьер Демо 2', '1994-02-02', 'DEMO-0000002', 'approved', 301, now());

SELECT set_config('foodflow.actor_type', 'client', true), set_config('foodflow.actor_user_id', '101', true);

INSERT INTO orders (
    id, client_id, restaurant_id, delivery_address, delivery_latitude, delivery_longitude,
    subtotal, delivery_fee, delivery_subsidy, delivery_tariff, courier_fee
)
VALUES
    (9001, 101, 1, 'Демонстрационный адрес клиента 1, Новокузнецк', 53.761000, 87.128000, 1060, 0, 100, 100, 90),
    (9002, 101, 2, 'Демонстрационный адрес клиента 1, Новокузнецк', 53.761000, 87.128000, 1080, 100, 0, 100, 90);

SELECT set_config('foodflow.actor_user_id', '102', true);

INSERT INTO orders (
    id, client_id, restaurant_id, delivery_address, delivery_latitude, delivery_longitude,
    subtotal, delivery_fee, delivery_subsidy, delivery_tariff, courier_fee
)
VALUES
    (9003, 102, 3, 'Демонстрационный адрес клиента 2, Новокузнецк', 53.752000, 87.116000, 517, 100, 0, 100, 90),
    (9004, 102, 4, 'Демонстрационный адрес клиента 2, Новокузнецк', 53.752000, 87.116000, 1240, 0, 100, 100, 90);

SELECT set_config('foodflow.actor_type', 'restaurant', true), set_config('foodflow.actor_user_id', '', true);

INSERT INTO orders (
    id, restaurant_id, api_key_id, external_ref, customer_name, customer_phone,
    delivery_address, delivery_latitude, delivery_longitude, delivery_fee, delivery_subsidy, delivery_tariff, courier_fee
)
VALUES
    (9005, 3, 501, 'DEMO-0001', 'Гость сайта ресторана', '+79990000001',
     'Демонстрационный адрес гостя, Новокузнецк', 53.755000, 87.121000, 0, 100, 100, 90);

INSERT INTO order_items (order_id, menu_item_id, item_name_snapshot, unit_price, quantity)
VALUES
    (9001, 1011, 'Фетучини с курицей и грибами', 590, 1),
    (9001, 1012, 'Салат Посольский', 470, 1),
    (9002, 1022, 'Пицца Пепперони', 590, 1),
    (9002, 1021, 'Пицца Маргарита', 490, 1),
    (9003, 1031, 'Чизбургер', 179, 2),
    (9003, 1033, 'Картофель фри', 159, 1),
    (9004, 1041, 'Хачапури по-аджарски', 590, 1),
    (9004, 1042, 'Хинкали с говядиной, 5 шт.', 650, 1);

INSERT INTO payments (order_id, kind, amount)
SELECT id, 'charge', total_amount FROM orders WHERE client_id IS NOT NULL;

UPDATE orders SET status = 'confirmed' WHERE id IN (9002, 9003, 9004);
UPDATE orders SET status = 'preparing' WHERE id IN (9002, 9003, 9004);
UPDATE orders SET status = 'ready' WHERE id IN (9003, 9004);

INSERT INTO courier_assignments (order_id, courier_id)
VALUES (9003, 201), (9004, 202);

UPDATE orders SET status = 'delivering' WHERE id IN (9003, 9004);

SELECT set_config('foodflow.actor_type', 'courier', true), set_config('foodflow.actor_user_id', '202', true);

UPDATE orders SET status = 'delivered' WHERE id = 9004;
UPDATE courier_assignments SET finished_at = now(), outcome = 'delivered' WHERE order_id = 9004;

INSERT INTO courier_locations (courier_id, latitude, longitude)
VALUES
    (201, 53.756000, 87.122000),
    (201, 53.756500, 87.122500),
    (202, 53.759000, 87.132000);

INSERT INTO support_tickets (id, created_by_user_id, order_id, subject, status)
VALUES (7001, 102, 9003, 'Тестовое обращение по доставке', 'in_progress');

INSERT INTO support_messages (ticket_id, author_user_id, body)
VALUES
    (7001, 102, 'Это демонстрационное сообщение клиента.'),
    (7001, 301, 'Это демонстрационный ответ администратора.');

ALTER TABLE users ALTER COLUMN id RESTART WITH 10001;
ALTER TABLE user_addresses ALTER COLUMN id RESTART WITH 10001;
ALTER TABLE restaurants ALTER COLUMN id RESTART WITH 10001;
ALTER TABLE menu_categories ALTER COLUMN id RESTART WITH 10001;
ALTER TABLE menu_items ALTER COLUMN id RESTART WITH 10001;
ALTER TABLE orders ALTER COLUMN id RESTART WITH 10001;
ALTER TABLE order_items ALTER COLUMN id RESTART WITH 10001;
ALTER TABLE restaurant_api_keys ALTER COLUMN id RESTART WITH 10001;
ALTER TABLE order_status_history ALTER COLUMN id RESTART WITH 10001;
ALTER TABLE support_tickets ALTER COLUMN id RESTART WITH 10001;
ALTER TABLE support_messages ALTER COLUMN id RESTART WITH 10001;

COMMIT;
