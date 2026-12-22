from datetime import date
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, StringConstraints

Text = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=160)]
OptionalText = Annotated[str, StringConstraints(strip_whitespace=True, max_length=500)]
Slot = Literal["unknown", "morning", "afternoon"]
Status = Literal["pending", "prepared", "delivered"]


class InputModel(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class OrderItem(InputModel):
    product: Text
    quantity: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=80)]
    preparation: OptionalText = ""


class OrderInput(InputModel):
    client: Text
    pickup_date: date
    slot: Slot = "unknown"
    status: Status = "pending"
    items: list[OrderItem] = Field(min_length=1, max_length=40)
    notes: OptionalText = ""


class Order(OrderInput):
    id: int
    created_at: str
    updated_at: str


class StatusInput(InputModel):
    status: Status


class LoginInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    password: str = Field(min_length=1, max_length=1024)
