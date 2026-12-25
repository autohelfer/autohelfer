"""Deterministische lokale Kampagnendaten; keine produktiven Dienste oder Kontakte."""
from copy import deepcopy
from datetime import date, timedelta
from uuid import uuid4

PRIVATE_CAMPAIGN_NOTE = 'PRIVAT_KAMPAGNE_GARANTIE_61'


def install_campaign_fixture(rpc, source):
    empty = deepcopy(source)
    for kind in ('kunden', 'fahrzeuge', 'auftraege'):
        empty[kind] = []
    empty['_c'].update(k=0, f=0, a=0)
    rpc('ah_workshop_import', {'p_data': empty, 'p_request_id': str(uuid4())})
    contact = rpc('ah_contact_manage', {'p_action': 'read', 'p_data': {}})
    day = date.fromisoformat(contact['day'])
    at = lambda n: (day + timedelta(days=n)).isoformat()
    names = [('Anna', 'Beispiel', 'de', '4000', 'Basel'), ('Benoît', 'Exemple', 'fr', '1000', 'Lausanne'),
        ('Carla', 'Esempio', 'it', '6900', 'Lugano'), ('Daniel', 'Muster', 'de', '4000', 'Basel'),
        ('Élise', 'Modèle', 'fr', '2000', 'Neuchâtel'), ('Fabio', 'Prova', 'it', '3000', 'Bern'),
        ('', 'Ohne Anrede', 'de', '4050', 'Basel'), ('Hanna', 'Test', 'de', '4050', 'Basel'),
        ('Ivo', 'Prüffall', 'de', '4001', 'Basel'), ('Jana', 'Exemple', 'fr', '1200', 'Genève'),
        ('Klara', 'Esempio', 'it', '6900', 'Lugano'), ('Leo', 'Vorlage', 'de', '5000', 'Aarau')]
    people = [dict(id=i, vorname=first, nachname=last, firma='', anrede='', kundenArt='privat', status='aktiv',
        sprache=lang, plz=plz, ort=town, strasse='Synthetischer Testweg 1', telefon='',
        mobile=f'079 000 06 {i:02}', email=f'kampagne{i:02}@example.test')
        for i, (first, last, lang, plz, town) in enumerate(names, 1)]
    people[5].update(mobile='', email='ungueltig')
    specs = [(1, 'VW', 'Golf', 2008, 210000), (1, 'Toyota', 'Yaris', 2022, 40000),
        (2, 'Renault', 'Clio', 2015, 175000), (3, 'Fiat', 'Tipo', 2020, 65000),
        (4, 'VW', 'Polo', 2019, 120000), (5, 'Peugeot', '208', 2012, 190000),
        (6, 'Nissan', 'Micra', 2018, 95000), (7, 'Opel', 'Corsa', 2010, None),
        (8, 'Volvo', 'V40', 2021, None), (9, 'Skoda', 'Octavia', 2016, 150000),
        (10, 'BMW', '118', 2017, 110000), (11, 'Audi', 'A3', 2020, 60000),
        (12, 'Seat', 'Leon', 2018, 80000)]
    cars = [dict(id=i, kundeId=kid, marke=brand, modell=model, erstzulassung=f'{year}-06-01',
        km=km, kennzeichen=f'BL{660000+i}', vin=f'WVWZZZ1KZ6W6{i:05}', farbe='blau' if i in (1, 3, 5) else 'weiss',
        status='aktiv') for i, (kid, brand, model, year, km) in enumerate(specs, 1)]
    jobs = []
    def job(fid, offset, text, status='erledigt'):
        car = cars[fid-1]
        jobs.append(dict(id=len(jobs)+1, kundeId=car['kundeId'], fahrzeugId=fid, datum=at(offset),
            abholDatum=at(offset), ankunft='10:00', abholung='11:00', status=status,
            beschreibung=text, mechanikerName='Pascal Runser', geplantH=1, positionen=[],
            material=[], diverses=[], zeiterfassung=[], checkliste=[], mechNotizen='', mechFotos=[], kosten=0))
    for fid, offset in ((1, -30), (2, -30), (3, -100), (4, -200), (5, -150),
            (6, -400), (7, -500), (10, -500), (11, -200), (12, -100), (13, -100)):
        job(fid, offset, 'Dokumentierter Besuch · Diagnose')
    job(3, 14, 'Radwechsel', 'geplant')
    job(10, 30, 'Service', 'geplant')
    job(11, 10, 'Bremsen vorne ersetzen', 'geplant')
    rpc('ah_workshop_reserve_ids', {'p_size': 32, 'p_request_id': str(uuid4())})
    rpc('ah_workshop_patch', {'p_operations': [dict(kind=kind, id=row['id'], before=None, after=row)
        for kind, rows in (('kunden', people), ('fahrzeuge', cars), ('auftraege', jobs)) for row in rows],
        'p_request_id': str(uuid4())})
    tires = [dict(id=100+fid, kundeId=cars[fid-1]['kundeId'], fahrzeugId=fid, einlagerungsNr=f'TEST-RW-{fid:02}',
        regal=f'TEST-{fid:02}', status='eingelagert', saison='winter', umfang='komplett',
        zustand='ok', pruefDatum=at(-20), groesse='205/55 R16', groesseSyncHinten=True)
        for fid in (1, 2, 3, 11, 12)]
    rpc('ah_shared', {'p_area': 'tires', 'p_rev': 0, 'p_value': {'rows': tires}})
    proofs = []
    for person in people:
        kid = person['id']
        profile = {'tone': 'sie', 'messageLang': person['sprache']}
        for channel, dest in (('wa', '41'+person['mobile'].replace(' ', '')[1:] if person['mobile'] else ''),
                ('mail', person['email'])):
            if kid in (6, 8):
                continue
            state = 'stop' if kid == 4 else 'ok'
            proof = dict(customer=kid, purpose='marketing', channel=channel, state=state, dest=dest,
                source='Bewusster synthetischer Zwecknachweis', attested=True)
            rpc('ah_contact_manage', {'p_action': 'consent', 'p_rev': 0, 'p_data': proof, 'p_request': str(uuid4())})
            proofs.append(proof)
            profile[channel] = dict(state=state, dest=dest, source=proof['source'], at=at(-100)+'T12:00:00Z')
        if kid == 10:
            profile['log'] = [dict(at=at(-10)+'T12:00:00Z', channel='wa', dest=profile['wa']['dest'],
                text='Synthetischer bestätigter früherer Kontakt', purpose='marketing')]
        rpc('ah_sales_save', {'p_key': f'a:{kid}', 'p_rev': 0, 'p_data': profile})
    private_inputs = []
    for fid, until in ((4, 60), (5, 55)):
        def private(action, data, id=None):
            current = rpc('ah_vehicle_history', {'p_action': 'read', 'p_vehicle': fid})
            return rpc('ah_vehicle_history', {'p_action': action, 'p_vehicle': fid, 'p_rev': current['rev'],
                'p_id': id, 'p_data': data, 'p_request': str(uuid4())})
        acquired = private('acquire', dict(date=at(-400), purchaseCHF=12345.67, reviewed=True))
        sale = dict(date=at(-300), buyer=cars[fid-1]['kundeId'], saleCHF=15400,
            warranty=dict(type='quality1', **{'from': at(-300)}, until=at(until),
                reference=PRIVATE_CAMPAIGN_NOTE, note=PRIVATE_CAMPAIGN_NOTE), reviewed=True)
        private('sell', sale, acquired['period'])
        private('note', {'text': PRIVATE_CAMPAIGN_NOTE})
        private_inputs.append(dict(vehicle=fid, purchaseDate=at(-400), sale=sale))
    return dict(day=at(0), kunden=people, fahrzeuge=cars, auftraege=jobs, tires=tires,
        proofs=proofs, privateInputs=private_inputs, privateMarker=PRIVATE_CAMPAIGN_NOTE)
