import { customers } from "./entities/customers";
import { detourServices } from "./entities/detour-services";
import { labours } from "./entities/labours";
import { labourPersons } from "./entities/labour-persons";
import { materials } from "./entities/materials";
import { operators } from "./entities/operators";
import { projects } from "./entities/projects";
import { vehicles } from "./entities/vehicles";

const ENTITIES = {
    vehicles, operators, materials, labours,
    "labour-persons": labourPersons,
    "detour-services": detourServices,
    customers, projects,
};

export function getEntity(key) {
    return Object.prototype.hasOwnProperty.call(ENTITIES, key) ? ENTITIES[key] : null;
}
