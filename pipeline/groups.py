"""How Overture's ~280 basic categories collapse into the 16 groups we compare on.

Only street-level, visitor-facing categories count. Offices, B2B services,
clinics and the like are left out on purpose: they are invisible from the
sidewalk, and they are where business-registry data (very uneven between
countries) inflates place counts. Leaving them out makes cities comparable.
"""

from __future__ import annotations

# (id, label shown in the app, Overture basic_category values)
GROUPS: list[tuple[str, str, tuple[str, ...]]] = [
    ("coffee", "Cafés", ("coffee_shop", "cafe", "non_alcoholic_beverage_venue", "smoothie_juice_bar")),
    ("restaurants", "Restaurants", ("restaurant",)),
    ("quick_bites", "Bakeries & quick bites", ("casual_eatery", "fast_food_restaurant", "food_truck_stand", "food_court")),
    ("bars", "Bars & pubs", ("bar", "lounge", "brewery", "winery", "distillery", "alcoholic_beverage_venue")),
    ("nightlife", "Clubs & live music", ("dance_club", "nightlife_venue", "music_venue", "comedy_club")),
    ("fashion", "Fashion boutiques", ("fashion_and_apparel_store",)),
    (
        "indie_shops",
        "Books, vintage & gifts",
        (
            "books_music_and_video_store",
            "second_hand_store",
            "flowers_and_gifts_store",
            "arts_crafts_and_hobby_store",
            "musical_instrument_and_pro_audio_store",
            "toys_and_games_store",
            "specialty_store",
        ),
    ),
    (
        "everyday_shops",
        "Everyday shopping",
        (
            "electronics_store",
            "hardware_home_and_garden_store",
            "department_store",
            "discount_store",
            "shopping_mall",
            "sporting_goods_store",
            "personal_care_and_beauty_store",
            "office_supply_store",
            "shopping",
        ),
    ),
    (
        "groceries",
        "Groceries & markets",
        ("food_and_beverage_store", "convenience_store", "farmers_market", "market", "pharmacy_and_drug_store"),
    ),
    (
        "culture",
        "Galleries, museums & theaters",
        (
            "art_gallery",
            "museum",
            "theatre_venue",
            "performing_arts_venue",
            "movie_theater",
            "arts_and_crafts_space",
            "cultural_center",
            "street_art",
            "arts_and_entertainment",
        ),
    ),
    ("sights", "Historic sights", ("historic_site", "monument", "religious_landmark", "fort", "lighthouse", "sculpture_statue")),
    (
        "fitness",
        "Gyms & studios",
        ("gym", "fitness_studio", "sport_or_fitness_facility", "wellness_service", "swimming_pool"),
    ),
    (
        "services",
        "Everyday services",
        ("personal_or_beauty_service", "laundry_service", "bank_or_credit_union", "animal_or_pet_service"),
    ),
    (
        "outdoors",
        "Parks & playgrounds",
        ("park", "playground", "dog_park", "beach", "garden", "recreational_trail_or_path", "plaza", "public_plaza"),
    ),
    (
        "family",
        "Schools & libraries",
        ("preschool", "elementary_school", "middle_school", "high_school", "library"),
    ),
    ("hotels", "Hotels", ("hotel", "lodging", "bed_and_breakfast", "inn", "resort", "hostel")),
]

GROUP_IDS = [g[0] for g in GROUPS]
GROUP_INDEX = {g[0]: i for i, g in enumerate(GROUPS)}
CATEGORY_TO_GROUP: dict[str, int] = {cat: i for i, (_, _, cats) in enumerate(GROUPS) for cat in cats}

# Lodging shown under "Places to stay". Private lodging (short-term rentals of
# unknown standing), campgrounds and RV parks are left out.
LODGING_CATEGORIES = {"hotel", "lodging", "bed_and_breakfast", "inn", "resort", "hostel"}

# Groups whose places make good "around here" examples, most characterful first.
NOTABLE_ORDER = [
    "coffee",
    "bars",
    "restaurants",
    "culture",
    "indie_shops",
    "quick_bites",
    "nightlife",
    "sights",
    "outdoors",
    "fashion",
    "groceries",
]


def group_of(basic_category: str | None) -> int | None:
    if basic_category is None:
        return None
    return CATEGORY_TO_GROUP.get(basic_category)
